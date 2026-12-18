import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { installRealRdkitModuleLoader } from "../../packages/chemdraft-cli/node_modules/@chemdraft/rdkit-adapter/src/testing";
import {
  BracketObjectSchema, MoleculeBondSchema, MoleculeObjectSchema, NativeStylePresets,
  SketchStylePreset, bracketPairs, createEmptyDocument, moleculeToMolfileV2000,
  moleculeToMolfileV3000, nativeDrawingStyleFromObjectStyle
} from "@chemdraft/chem-core";
import { createNameDictionary, resolveChemicalName } from "../../packages/document-workflow-core/src/nameDictionary";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createChemDraftMcpServer } from "../../packages/chemdraft-mcp/src/server";
import { depictSmiles, depictSmilesInWorker } from "../../packages/chemdraft-cli/src/document";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
beforeAll(() => installRealRdkitModuleLoader());
/** The radical refusal every surface states for input RDKit did not read. */
const rdkitOutageRule = "When RDKit has not read a SMILES (it is unavailable, failed to load, or cannot parse it), any '[' or '|' " +
  "anywhere in the SMILES is refused, naming the first one and its character position, because its radicals cannot be " +
  "checked; only SMILES with neither may then use the OpenChemLib fallback.";
const skillRoot = join(root, "skills", "chemdraft");
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n");

function markdownFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? markdownFiles(path) : entry.name.endsWith(".md") ? [path] : [];
  });
}

function syntax(path: string): ts.SourceFile {
  return ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function visit(node: ts.Node, callback: (node: ts.Node) => void): void {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) ||
    ts.isParenthesizedExpression(expression)) expression = expression.expression;
  return expression;
}

function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression {
  const entry = object.properties.find((candidate): candidate is ts.PropertyAssignment =>
    ts.isPropertyAssignment(candidate) &&
    (ts.isIdentifier(candidate.name) || ts.isStringLiteral(candidate.name)) && candidate.name.text === name
  );
  if (!entry) throw new Error(`Source shape changed: missing ${name}`);
  return unwrap(entry.initializer);
}

/** Read the dispatch array, not filenames, help prose or a copied list. */
function commandSources(): Map<string, ts.SourceFile> {
  const directory = join(root, "packages", "chemdraft-cli", "src", "commands");
  const source = syntax(join(directory, "index.ts"));
  let table: ts.ArrayLiteralExpression | undefined;
  visit(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
      node.name.text === "commands" && node.initializer) {
      const value = unwrap(node.initializer);
      if (!ts.isArrayLiteralExpression(value)) throw new Error("CLI dispatch is no longer a literal array");
      table = value;
    }
  });
  if (!table) throw new Error("CLI command table not found");
  const result = new Map<string, ts.SourceFile>();
  for (const element of table.elements) {
    if (!ts.isObjectLiteralExpression(element)) throw new Error("Unknown CLI dispatch entry shape");
    const name = property(element, "name");
    if (!ts.isStringLiteral(name)) throw new Error("CLI command name must be resolved statically");
    let module: string | undefined;
    visit(property(element, "load"), (node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] && ts.isStringLiteral(node.arguments[0])) module = node.arguments[0].text;
    });
    if (!module) throw new Error(`No source module for ${name.text}`);
    if (result.has(name.text)) throw new Error(`Duplicate CLI command ${name.text}`);
    result.set(name.text, syntax(resolve(directory, `${module}.ts`)));
  }
  if (!result.size) throw new Error("CLI dispatch is empty");
  return result;
}

/** Follow parseOptions' actual second argument, including inline objects. */
function acceptedFlags(source: ts.SourceFile): Set<string> {
  const declarations = new Map<string, ts.Expression>();
  // Shared figure flags live beside the commands. Follow that deliberately
  // static spread so the drift guard sees the actual parser contract.
  for (const optionSource of [source, syntax(join(dirname(source.fileName), "..", "figureStyle.ts"))]) {
    visit(optionSource, (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        declarations.set(node.name.text, unwrap(node.initializer));
      }
    });
  }
  const flags = new Set<string>();
  const collect = (definition: ts.Expression): void => {
    definition = unwrap(definition);
    if (ts.isIdentifier(definition)) {
      const resolved = declarations.get(definition.text);
      if (!resolved) throw new Error(`Cannot resolve option definition ${definition.text}`);
      collect(resolved);
      return;
    }
    if (!ts.isObjectLiteralExpression(definition)) throw new Error("Unresolved CLI option definition");
    for (const entry of definition.properties) {
      if (ts.isSpreadAssignment(entry)) { collect(entry.expression); continue; }
      if (!ts.isPropertyAssignment(entry) || !ts.isStringLiteral(entry.name) ||
        !entry.name.text.startsWith("--")) throw new Error("Unresolved CLI option definition");
      flags.add(entry.name.text);
    }
  };
  let parsers = 0;
  visit(source, (node) => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) ||
      node.expression.text !== "parseOptions") return;
    parsers++;
    let definition: ts.Expression | undefined = node.arguments[1] && unwrap(node.arguments[1]);
    if (!definition) {
      throw new Error(`Cannot resolve option definitions in ${source.fileName}`);
    }
    collect(definition);
  });
  if (parsers !== 1 || flags.size === 0) throw new Error(`CLI parser shape changed: ${source.fileName}`);
  return flags;
}

function toolNames(source: ts.SourceFile): string[] {
  const names: string[] = [];
  visit(source, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "registerTool") {
      const name = node.arguments[0];
      if (!name || !ts.isStringLiteral(name)) throw new Error("Cannot statically resolve MCP registration");
      names.push(name.text);
    }
  });
  if (!names.length) throw new Error("No MCP tools found");
  return names;
}

/** Parse the deliberately small YAML mapping without adding a runtime dependency.
 * Accept plain/quoted strings and folded/literal block scalars; reject other YAML.
 */
function frontmatter(markdown: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(markdown);
  if (!match) throw new Error("Missing YAML frontmatter");
  const lines = match[1]!.split("\n");
  const fields: Record<string, string> = {};
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (!line.trim() || line.startsWith("#")) continue;
    const entry = /^([a-zA-Z][\w-]*):[ \t]*(.*)$/.exec(line);
    if (!entry || fields[entry[1]!] !== undefined) throw new Error(`Invalid/duplicate YAML entry: ${line}`);
    let value = entry[2]!;
    if (/^[>|]-?$/.test(value)) {
      const block: string[] = [];
      while (lines[index + 1]?.startsWith("  ")) block.push(lines[++index]!.slice(2));
      value = block.join(value.startsWith(">") ? " " : "\n");
    } else if (value.startsWith('"')) {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed !== "string") throw new Error("YAML value must be a string");
      value = parsed;
    } else if (value.startsWith("'")) {
      if (!/^'(?:[^']|'')*'$/.test(value)) throw new Error("Invalid YAML quoted scalar");
      value = value.slice(1, -1).replace(/''/g, "'");
    } else if (!value || /:\s|\s#|^[\[\]{}&*!|>%@`]/.test(value) ||
      /^(?:true|false|null|~|[-+]?\d+(?:\.\d+)?)$/i.test(value)) {
      throw new Error(`Unsupported YAML scalar: ${value}`);
    }
    fields[entry[1]!] = value;
  }
  return fields;
}

function codeBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  let fence: string | undefined;
  let lines: string[] = [];
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const start = /^\s{0,3}(`{3,}|~{3,})[^`~]*$/.exec(line);
    if (!fence && start) { fence = start[1]!; lines = []; }
    else if (fence && new RegExp(`^\\s{0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)) {
      blocks.push(lines.join("\n")); fence = undefined;
    } else if (fence) lines.push(line);
  }
  if (fence) throw new Error("Unclosed Markdown code fence");
  return blocks;
}

/** Keep quotes for shell-safety checks; never evaluate documented commands. */
function shellTokens(line: string): string[] {
  return line.match(/"[^"\n]*"|'(?:''|[^'])*'|<[^>\n]+>|&&|\|\||[|;<>]|[^\s|;<>]+/g) ?? [];
}

function optionValue(tokens: readonly string[], option: string): string | undefined {
  for (const [index, token] of tokens.entries()) {
    if (token === option) return tokens[index + 1];
    if (token.startsWith(`${option}=`)) return token.slice(option.length + 1);
  }
  return undefined;
}

function documentStyleOutputErrors(block: string): string[] {
  const errors: string[] = [];
  for (const line of block.replace(/(?:\\|`|\^)\s*\n/g, " ").split("\n")) {
    const tokens = shellTokens(line).map((token) => /^(['"])[\s\S]*\1$/.test(token) ? token.slice(1, -1) : token);
    if (optionValue(tokens, "--style") !== "document") continue;
    const out = optionValue(tokens, "--out");
    if (out && /\.(?:chemdraft|pdf)$/i.test(out)) {
      errors.push(`--style document cannot write ${out}: ${line}`);
    }
  }
  return errors;
}

function shellSafetyErrors(block: string): string[] {
  const errors: string[] = [];
  for (const line of block.replace(/\r\n?/g, "\n").replace(/(?:\\|`|\^)\s*\n/g, " ").split("\n")) {
    const tokens = shellTokens(line);
    for (const [index, token] of tokens.entries()) {
      const serverName = token === "chemdraft" && tokens[index + 1] === "--" &&
        tokens[0] !== undefined && ["claude", "codex"].includes(tokens[0]) &&
        tokens[1] === "mcp" && tokens[2] === "add";
      if (token === "chemdraft" && !serverName) {
        // MCP registrations use chemdraft as the server name, before the -- separator.
        const launcher = tokens.slice(index - 5, index);
        if (launcher.length !== 5 || launcher[0] !== "pnpm" || launcher[1] !== "-s" ||
          launcher[2] !== "--config.shell-emulator=true" || launcher[3] !== "--dir" ||
          !launcher[4] || launcher[4].startsWith("--")) {
          errors.push(`Use pnpm -s --config.shell-emulator=true --dir <checkout>: ${line}`);
        }
      }
      if (!token.startsWith("--") || token === "--") continue;
      const equals = token.indexOf("=");
      const value = equals < 0 ? tokens[index + 1] : token.slice(equals + 1);
      if (value?.includes(",") && !/^'(?:''|[^'])*'$/.test(value)) {
        errors.push(`Single-quote comma-separated flag value ${value}: ${line}`);
      }
    }
  }
  return errors;
}

/** Tokenize shell examples without evaluating them; quoted values stay together. */
function invocationErrors(block: string, commands: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const errors: string[] = [];
  const logicalLines = block.replace(/(?:\\|`|\^)\s*\n/g, " ").split("\n");
  for (const line of logicalLines) {
    const tokens = (line.match(/"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|&&|\|\||[|;<>]|[^\s|;<>]+/g) ?? [])
      .map((token) => /^(['"])[\s\S]*\1$/.test(token) ? token.slice(1, -1) : token);
    for (let index = 0; index < tokens.length; index++) {
      if (tokens[index] !== "chemdraft") continue;
      // In client registration this token is a server name, not an executable/script.
      if (tokens[index + 1] === "--" && ["claude", "codex"].includes(tokens[0] ?? "") &&
        tokens[1] === "mcp" && tokens[2] === "add") continue;
      const command = tokens[index + 1];
      if (command === "--help") continue;
      const flags = command && commands.get(command);
      if (!flags) { errors.push(`Unknown subcommand ${command ?? "(missing)"}: ${line}`); continue; }
      for (let cursor = index + 2; cursor < tokens.length; cursor++) {
        const token = tokens[cursor]!;
        if (["|", "||", "&&", ";", ">", "<"].includes(token) || token.startsWith("#")) break;
        if (token !== "--" && token.startsWith("--") && !flags.has(token)) errors.push(`Unknown ${command} flag ${token}: ${line}`);
      }
    }
  }
  return errors;
}

/** Long options only: bare -- is a separator, and -s belongs to pnpm. */
function mentionedFlags(text: string): string[] {
  return [...text.matchAll(/(?<![\w-])--[a-zA-Z][\w-]*/g)].map((match) => match[0]);
}

function singleCommand(text: string, commands: ReadonlyMap<string, ReadonlySet<string>>): string | null | undefined {
  // An option such as --render is not a mention of the render subcommand.
  const words = new Set(text.replace(/--[a-zA-Z][\w-]*/g, "").toLowerCase().match(/\b[a-z]+\b/g));
  const names = [...commands.keys()].filter((name) => words.has(name));
  return names.length === 1 ? names[0] : names.length ? null : undefined;
}

/** Remove other tools' options only within their own invocation/configuration.
 * pnpm's --dir/--filter precede the script; git/node and client registration
 * have their own options. Never exempt these flag names in ChemDraft prose.
 */
function cliOptionText(text: string): string {
  return text
    .replace(/\b(?:claude|codex)\s+mcp\s+add\b[^\n`]*?(?=\s+--\s+|$)/g, "")
    .replace(/\b(?:git|node)\s+[^\n`|;]+/g, "")
    // Exempt only this exact pnpm setting before the script, never CLI flags or prose.
    .replace(/\bpnpm\s+(?:(?:-s|--config\.shell-emulator=true|--(?:dir|filter)\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s`|;]+))\s+)*/g, "")
    // This is the repository packaging script, not a headless subcommand.
    .replace(/\bplugin:package\s+[^\n`|;]+/g, "")
    // MCP launch arrays document pnpm options, not ChemDraft CLI options.
    .replace(/\[\s*(?:"\/d"\s*,\s*"\/c"\s*,\s*"pnpm"\s*,\s*)?"-s"\s*,\s*"--dir"\s*,[^\]\n]*"chemdraft-mcp"\s*\]/g, "");
}

/** Check every option mention, with headings/table rows providing command scope.
 * Unscoped or ambiguous mentions must exist on at least one dispatched command.
 */
function documentedFlagErrors(markdown: string, commands: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const errors: string[] = [];
  const headings: { level: number; command: string | null | undefined }[] = [];
  let fence: string | undefined;
  let tableCommand: string | null | undefined;
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  for (const [index, line] of lines.entries()) {
    const marker = /^\s{0,3}(`{3,}|~{3,})[^`~]*$/.exec(line);
    if (!fence && marker) { fence = marker[1]!; continue; }
    if (fence && new RegExp(`^\\s{0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)) {
      fence = undefined; continue;
    }
    const heading = !fence && /^\s{0,3}(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      while (headings.length && headings[headings.length - 1]!.level >= level) headings.pop();
      headings.push({ level, command: singleCommand(heading[2]!, commands) });
    }
    const text = cliOptionText(line);
    const isRow = !fence && /^\s*\|/.test(line);
    if (!isRow) tableCommand = undefined;
    else {
      // Only explicit command cells count; {name, smiles} and "same as render"
      // describe data, not the command whose options this table documents.
      const cells = [...text.matchAll(/`([a-z]+)`/g)].map((match) => match[1]!);
      const names = new Set(cells.filter((name) => commands.has(name)));
      if (names.size) tableCommand = names.size === 1 ? [...names][0] : null;
    }
    // Hyphenated subcommands (render-document) are one name, not "render".
    const invocation = /\bchemdraft\s+([a-z][a-z-]*)\b/.exec(text);
    const scope = tableCommand !== undefined ? tableCommand :
      [...headings].reverse().find((entry) => entry.command !== undefined)?.command;
    const command = invocation?.[1] ?? scope ?? undefined;
    for (const flag of mentionedFlags(text)) {
      const accepted = command ? commands.get(command)?.has(flag) :
        [...commands.values()].some((options) => options.has(flag));
      if (!accepted) errors.push(`Line ${index + 1}: Unknown ${command ?? "CLI"} flag ${flag}: ${line}`);
    }
  }
  return errors;
}

const commandFiles = commandSources();
const flags = new Map([...commandFiles].map(([name, source]) => [name, acceptedFlags(source)]));
const tools = toolNames(syntax(join(root, "packages", "chemdraft-mcp", "src", "server.ts")));
const entrypoint = read(join(skillRoot, "SKILL.md"));

describe("ChemDraft agent skill drift guard", () => {
  it("contains no byte-order mark characters in Markdown files", () => {
    const offendingFiles = markdownFiles(skillRoot).filter((path) => read(path).includes("\uFEFF"));
    expect(offendingFiles, `U+FEFF found in: ${offendingFiles.join(", ")}`).toEqual([]);
  });

  it("has valid Agent Skills frontmatter", () => {
    const metadata = frontmatter(entrypoint);
    expect(metadata.name).toBe("chemdraft");
    expect(metadata.name).toBe(basename(skillRoot));
    expect(metadata.name).toMatch(/^[a-z0-9-]{1,64}$/);
    expect(metadata.description?.length).toBeGreaterThan(0);
    expect(metadata.description?.length).toBeLessThanOrEqual(1024);
    expect(metadata.description).not.toMatch(/[<>]/);
  });

  it("mentions every dispatched CLI command and registered MCP tool", () => {
    for (const name of [...flags.keys(), ...tools]) {
      expect(entrypoint, `Missing ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
    }
    // Exact table coverage catches removals as well as additions/renames.
    const rows = [...entrypoint.matchAll(/\|[^|\n]+\| `([a-z0-9-]+)` \| `([a-z0-9_]+)` \|/g)];
    expect(rows.map((row) => row[1]!).sort()).toEqual([...flags.keys()].sort());
    expect(rows.map((row) => row[2]!).sort()).toEqual([...tools].sort());
  });

  it("uses only source-accepted subcommands and flags in all fenced examples", () => {
    const errors = markdownFiles(skillRoot).flatMap((path) =>
      codeBlocks(read(path)).flatMap((block) => invocationErrors(block, flags).map((error) => `${path}: ${error}`))
    );
    expect(errors).toEqual([]);
  });

  it("does not combine document style with PDF or ChemDraft output in fenced examples", () => {
    const errors = markdownFiles(skillRoot).flatMap((path) =>
      codeBlocks(read(path)).flatMap((block) => documentStyleOutputErrors(block).map((error) => `${path}: ${error}`))
    );
    expect(errors).toEqual([]);
  });

  it("uses only source-accepted flags everywhere in the skill", () => {
    const errors = markdownFiles(skillRoot).flatMap((path) =>
      documentedFlagErrors(read(path), flags).map((error) => `${path}: ${error}`)
    );
    expect(errors).toEqual([]);
  });

  it("uses the shared launcher and single-quotes comma lists in fenced examples", () => {
    const errors = markdownFiles(skillRoot).flatMap((path) =>
      codeBlocks(read(path)).flatMap((block) => shellSafetyErrors(block).map((error) => `${path}: ${error}`))
    );
    expect(errors).toEqual([]);
  });

  it("detects unsafe launchers and lists across shells without spawning processes", () => {
    for (const checkout of ["checkout", '"path with spaces"', "'$checkout'", "<checkout>", '"<checkout>"']) {
      const launch = `pnpm -s --config.shell-emulator=true --dir ${checkout} chemdraft`;
      expect(shellSafetyErrors(`${launch} analyze --methods 'rdkit.composition,rdkit.tpsa'`)).toEqual([]);
      expect(shellSafetyErrors(`${launch} nmr --nuclei 1H,13C`)).toHaveLength(1);
      expect(shellSafetyErrors(`${launch} nmr --nuclei=1H,13C`)).toHaveLength(1);
      expect(shellSafetyErrors(`${launch} nmr --nuclei "1H,13C"`)).toHaveLength(1);
      expect(shellSafetyErrors(`${launch} nmr --nuclei='1H,13C'`)).toEqual([]);
      expect(shellSafetyErrors(`${launch.replace("--config.shell-emulator=true ", "")} render --help`)).toHaveLength(1);
      expect(documentedFlagErrors(`${launch} render --width 600`, flags)).toEqual([]);
      expect(documentedFlagErrors(`${launch} render --config.shell-emulator=true`, flags)).toHaveLength(1);
    }
    expect(shellSafetyErrors("chemdraft render --help")).toHaveLength(1);
    expect(documentedFlagErrors("Use `--config.shell-emulator=true` here.", flags)).toHaveLength(1);
    expect(documentedFlagErrors("pnpm -s --config.shell-emulator=false --dir checkout chemdraft render", flags).length).toBeGreaterThan(0);
    for (const continuation of ["\\", "`", "^"]) {
      expect(shellSafetyErrors(`pnpm -s --config.shell-emulator=true ${continuation}\r\n--dir "$checkout" chemdraft nmr --nuclei '1H,13C'`)).toEqual([]);
    }
    expect(shellSafetyErrors("claude mcp add --scope user chemdraft -- pnpm -s --dir checkout chemdraft-mcp")).toEqual([]);
    expect(shellSafetyErrors("codex mcp add chemdraft -- pnpm -s --dir checkout chemdraft-mcp")).toEqual([]);
    expect(codeBlocks("```sh\r\nchemdraft render --help\r\n```\r\n")).toEqual(["chemdraft render --help"]);
  });

  it("routes appearance requests to the art reference", () => {
    expect(entrypoint).toMatch(/\]\(references\/art\.md\)/);
    expect(entrypoint).toMatch(/Never tell a user ChemDraft cannot produce a visual style/);
    // Text objects read fontSizePx; fontSize as a key is silently ignored by the renderer.
    const textStyleDocs = [...markdownFiles(skillRoot),
      join(root, "packages", "chemdraft-cli", "README.md"),
      join(root, "packages", "chemdraft-mcp", "README.md")];
    const unread = textStyleDocs.filter((path) => /\bfontSize(?!Px)\s*:/.test(read(path)));
    expect(unread).toEqual([]);
  });

  // 1.2 adds native objects and presets, not new CLI/MCP operations. Validate
  // the documented fragments against the model instead of inventing flags.
  it("keeps the documented preset ids and Sketch recipe aligned with native presets", () => {
    const art = read(join(skillRoot, "references", "art.md"));
    const presetSection = art.split("## Native style presets")[1]!.split("## Find the ids")[0]!;
    const rows = [...presetSection.matchAll(/\| ([^|\n]+) \| `(chemdraft\.[a-z0-9]+)` \|/g)];
    expect(rows.map(row => ({ name: row[1], id: row[2] }))).toEqual(
      NativeStylePresets.map(({ name, id }) => ({ name, id }))
    );
    expect(presetSection).toContain("Setting only\n`stylePresetId` does not apply its values");
    const acs = NativeStylePresets.find(preset => preset.id === "chemdraft.acs1996")!;
    expect(nativeDrawingStyleFromObjectStyle({ stylePresetId: acs.id }).bondStrokeWidthPx)
      .not.toBe(acs.drawing.bondStrokeWidthPx);

    const recipe = codeBlocks(art.split("### 5. Hand-sketched look")[1]!.split("### 6.")[0]!)[0]!;
    const molecule = { style: {} as Record<string, unknown> };
    const page = { objects: [] };
    // This is the skill's native JSON edit, with no shell or engine calls.
    new Function("mol", "page", recipe)(molecule, page);
    expect(molecule.style.atomLabelFontFamily).toBe(SketchStylePreset.drawing.atomLabelFontFamily);
    expect(molecule.style.visualEffects).toEqual([
      expect.objectContaining(SketchStylePreset.drawing.visualEffects[0])
    ]);
  });

  it("validates the documented wavy bond and its unknown-stereo MOL encoding", () => {
    const art = read(join(skillRoot, "references", "art.md"));
    const section = art.split("### Wavy single bonds")[1]!.split("Gradients are")[0]!;
    const bond = MoleculeBondSchema.parse(JSON.parse(codeBlocks(section)[0]!));
    expect(bond.display?.bondStyle).toBe("wavy");
    expect(MoleculeBondSchema.safeParse({ ...bond, order: "double" }).success).toBe(false);
    const molecule = MoleculeObjectSchema.parse({
      id: "m", type: "molecule", x: 0, y: 0, width: 22, height: 22,
      structure: "", structureFormat: "unknown",
      atoms: [bond.fromAtomId, bond.toAtomId].map((id, index) => ({ id, element: "C", x: index * 22, y: 0 })),
      bonds: [bond]
    });
    const options = { kekuleBondOrders: new Map<string, number>() };
    const v2000 = moleculeToMolfileV2000(molecule, options).contents.split("\n");
    expect(Number(v2000[6]!.slice(9, 12))).toBe(4);
    expect(moleculeToMolfileV3000(molecule, options).contents).toContain("CFG=2");
    expect(section).toContain("unknown center at `fromAtomId`");
    expect(entrypoint).toContain("not a cosmetic effect");
  });

  it("validates the documented repeat pair and distinguishes native rendering from graph export", async () => {
    const art = read(join(skillRoot, "references", "art.md"));
    const section = art.split("#### Round brackets and repeat labels")[1]!.split("#### Electron marks")[0]!;
    const pair = BracketObjectSchema.array().parse(JSON.parse(codeBlocks(section)[0]!));
    expect(bracketPairs(pair).size).toBe(1);
    expect(pair.map(bracket => bracket.side)).toEqual(["open", "close"]);
    expect(pair.find(bracket => bracket.side === "close")?.label).toBe("n");

    const document = createEmptyDocument();
    const molecule = MoleculeObjectSchema.parse({
      id: "m", type: "molecule", x: 120, y: 120, width: 22, height: 22,
      structure: "", structureFormat: "unknown", atoms: [{ id: "a", element: "C", x: 0, y: 0 }]
    });
    document.pages[0]!.objects = [molecule, ...pair];
    const { repeatUnitMolfileGroups, repeatUnitExportWarnings } = await import("../../packages/export-engine/src/repeatUnits");
    const { bracketLabelPlan } = await import("@chemdraft/layout-engine");
    expect(pair.map(bracketLabelPlan)).toEqual([undefined, expect.objectContaining({ text: "n" })]);
    const groups = repeatUnitMolfileGroups(document, [molecule], []);
    expect(groups).toEqual([{ objectId: "close", label: "n", atomIds: ["a"] }]);
    const mol = moleculeToMolfileV3000(molecule, { kekuleBondOrders: new Map(), repeatUnitGroups: groups });
    expect(mol.contents).toContain(" SRU ");
    expect(mol.contents).toContain("LABEL=n");
    expect(repeatUnitExportWarnings(document, "SMILES")).toEqual([
      expect.objectContaining({ code: "export.repeat_unit_not_represented", message: expect.stringContaining("only the bare structure is written") })
    ]);
    const files = read(join(skillRoot, "references", "files.md"));
    expect(files).toContain("accept SMILES, not an edited native document");
    expect(flags.get("export")).not.toContain("--document");
    expect(files).toContain("Binary CDX import and browser structure search are app-only");
  });

  it("documents dictionary provenance without treating an engine failure as a parse miss", async () => {
    // Synthetic dictionary data tests routing; corpus identity coverage lives in the CLI suite.
    const lookup = createNameDictionary(async () => "CO\tSynthetic name\t\tfixture-identity");
    let fallbacks = 0;
    const dictionary = async (query: string) => { fallbacks++; return lookup(query); };
    const result = await resolveChemicalName("Synthetic name", async () => ({ failureReason: "Synthetic parse miss" }), dictionary);
    expect(result).toMatchObject({ source: "dictionary", matchedName: "Synthetic name", smiles: "CO" });
    expect(await resolveChemicalName("Synthetic name", async () => ({ smiles: "CO" }), dictionary))
      .toMatchObject({ source: "opsin" });
    await expect(resolveChemicalName("Synthetic name", async () => { throw new Error("Engine unavailable"); }, dictionary))
      .rejects.toThrow("Engine unavailable");
    expect(fallbacks).toBe(1);
    const files = read(join(skillRoot, "references", "files.md"));
    expect(files).toContain('`source: "template" | "opsin" | "dictionary"`');
    expect(files).toContain("`matchedName` or `matchedCas`");
    expect(files).toMatch(/does not replace\s+a missing, failed or timed-out OPSIN engine/);
  });

  it("keeps the skill description discoverable for representative requests", () => {
    const description = frontmatter(entrypoint).description;
    expect(description.length).toBeLessThan(1024);
    for (const phrase of ["R/S", "NMR", "pKa", "CDXML", "hand-sketched", "grid", "name"]) {
      expect(description).toContain(phrase);
    }
  });

  it("keeps fixed-scale document figures aligned with CLI, MCP, and README", () => {
    const documentCommands = ["render", "grid", "reaction", "render-document", "document"];
    const cliReadme = read(join(root, "packages", "chemdraft-cli", "README.md"));
    expect(entrypoint).toContain("--style document");
    expect(entrypoint).toContain("style: \"document\"");
    expect(entrypoint).toContain("--dpi");
    expect(entrypoint).toMatch(/Never scale, zoom, stretch or crop a structure/);
    expect(entrypoint).toContain("natural size (100%)");
    for (const command of documentCommands) {
      expect(flags.get(command), `${command} accepts document style`).toContain("--style");
      expect(flags.get(command), `${command} accepts document PNG DPI`).toContain("--dpi");
    }
    expect(cliReadme).toContain("--style fit|document");
    expect(cliReadme).toContain("--dpi <n>");
    expect(documentedFlagErrors(cliReadme, flags)).toEqual([]);
    const mcp = read(join(root, "packages", "chemdraft-mcp", "src", "server.ts"));
    expect(mcp.match(/style: z\.enum\(FigureStyles\)\.optional\(\)/g)).toHaveLength(documentCommands.length);
  });

  it("keeps the radical rule aligned with CLI, MCP and README", () => {
    const collapse = (text: string) => text.replace(/\s+/g, " ");
    const files = {
      cliReadme: join(root, "packages", "chemdraft-cli", "README.md"),
      mcpReadme: join(root, "packages", "chemdraft-mcp", "README.md"),
      skill: join(skillRoot, "SKILL.md"),
      files: join(skillRoot, "references", "files.md"),
      drawing: join(skillRoot, "references", "drawing.md"),
      server: join(root, "packages", "chemdraft-mcp", "src", "server.ts"),
      reaction: join(root, "packages", "chemdraft-cli", "src", "commands", "reaction.ts")
    };
    const text = Object.fromEntries(Object.entries(files).map(([key, path]) => [key, collapse(read(path))])) as Record<keyof typeof files, string>;
    const rule = "Radicals with one or two unpaired electrons on an atom are drawn with editable radical dots and exported only when their identity is verified; any other radical is refused rather than silently changed.";
    const agents = "Agent labels are formulas; a radical agent is refused, so give a radical as a reactant or product or name it in the conditions.";
    const help = "Agents are validated and shown above the arrow as composition formulas; an agent whose composition cannot be computed fails the job, and so does a radical agent: give a radical as a reactant or product, or name it in --conditions.";
    for (const key of ["cliReadme", "mcpReadme", "skill", "files", "server"] as const) expect(text[key], key).toContain(rule);
    for (const key of ["mcpReadme", "drawing", "server"] as const) expect(text[key], key).toContain(agents);
    for (const key of ["cliReadme", "reaction"] as const) expect(text[key], key).toContain(help);
    // stereo and nmr refuse every radical, and each surface says so for both tools.
    const nmrRefusal = "A radical SMILES is refused, naming the atom that carries it, rather than silently changed.";
    for (const key of ["cliReadme", "mcpReadme", "skill", "files", "server"] as const) expect(text[key], key).toContain(rdkitOutageRule);
    expect(text.mcpReadme).toContain("check_stereo and predict_nmr still refuse radicals: a radical SMILES is refused, naming the atom that carries it, rather than silently changed.");
    expect(text.cliReadme).toContain("The stereo and nmr commands still refuse radical SMILES, naming the atom that carries the radical.");
    expect(text.skill).toContain("stereo/check_stereo and nmr/predict_nmr still refuse radicals.");
    for (const [key, value] of Object.entries(text)) {
      expect(value, key).not.toContain("Radical inputs remain refused");
      expect(value, key).not.toContain("Refused radicals remain refusals");
    }
  });

  it("states the radical refusals in the live MCP descriptions, worded as the CLI actually refuses", async () => {
    const server = createChemDraftMcpServer();
    const client = new Client({ name: "chemdraft-skill-test", version: "0.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const { tools: listed } = await client.listTools();
      const description = (name: string) => listed.find(tool => tool.name === name)?.description ?? "";
      expect(description("predict_nmr")).toContain("A radical SMILES is refused, naming the atom that carries it, rather than silently changed.");
      for (const name of ["predict_nmr", "check_stereo", "render_structure", "export_structure", "build_document"]) {
        expect(description(name), name).toContain(rdkitOutageRule);
      }
    } finally {
      await client.close();
      await server.close();
    }
    // predict_nmr reads its structure through depictSmiles: its refusals name the atom, as the description says.
    await expect(depictSmiles("C[CH]C")).rejects.toThrow(/^Atom 2 carries 1 radical electron; this command does not accept radicals\.$/);
    // Without RDKit's reading, the refusal names the first "[" or "|" and its position.
    const outage = { standardOnly: true, rdkitLoadFailure: "skill test" };
    await expect(depictSmilesInWorker("CC[Cu]", () => undefined, outage)).rejects.toThrow(
      'SMILES "CC[Cu]": RDKit did not read it (RDKit failed to load: skill test), so ChemDraft cannot check the bracket "[Cu]" at character 3 ' +
      "for radicals and refuses rather than draw it with the OpenChemLib fallback.");
    await expect(depictSmilesInWorker("CC |^1:1|", () => undefined, outage)).rejects.toThrow(
      'cannot check the CXSMILES "|" at character 4 ("|^1:1|", a radical field on atom 2) for radicals');
  }, 60_000);

  it("states the verified desktop-only structure-to-name path", () => {
    const plugins = read(join(skillRoot, "references", "plugins.md"));
    for (const text of [entrypoint, plugins]) {
      expect(text).toContain("Orthonym");
      expect(text).toContain("github.com/jgassens/ChemDraft-Orthonym-Plugin");
      expect(text).toContain("CLI and MCP cannot name a structure");
      expect(text).toMatch(/Never invent or recall a structure name|invent or recall a structure-to-name result/);
    }
    expect(entrypoint).toContain("OPSIN parses it back");
    expect(entrypoint).toMatch(/canonical isomeric\s+SMILES/);
  });

  it("documents recipe 11's native grouping and editable fill limitation", () => {
    const recipes = read(join(skillRoot, "references", "recipes.md")).split("## 11.")[1]!;
    const art = read(join(skillRoot, "references", "art.md")).split("### 7.")[1]!;
    for (const text of [recipes, art]) {
      expect(text).toContain("native group");
      expect(text).toContain("Arrange > Ungroup");
      expect(text).toContain("do not follow atom edits");
    }
    expect(read(join(skillRoot, "scripts", "ring-style.mjs"))).toContain("childObjectIds:");
  });

  it("keeps setup's CLI and MCP counts aligned with source registrations", () => {
    const setup = read(join(skillRoot, "references", "setup.md"));
    expect(setup).toContain(`CLI help lists ${flags.size} commands`);
    expect(setup).toContain(`all ${tools.length} tools`);
  });

  it("resolves every relative Markdown link", () => {
    for (const path of markdownFiles(skillRoot)) {
      // Markdown prose only; example code may legitimately contain brackets and parentheses.
      const prose = read(path).replace(/(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2(?=\n|$)/g, "$1");
      const targets = [
        ...[...prose.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+["'][^\n]*?["'])?\s*\)/g)].map((match) => match[1]!),
        ...[...prose.matchAll(/^\s*\[[^\]]+\]:\s*(<[^>]+>|\S+)/gm)].map((match) => match[1]!)
      ];
      for (let target of targets) {
        target = target.replace(/^<|>$/g, "");
        if (/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(target)) continue;
        const pathname = decodeURIComponent(target.split(/[?#]/, 1)[0]!);
        expect(existsSync(resolve(dirname(path), pathname)), `${path}: broken link ${target}`).toBe(true);
      }
    }
  });

  it("detects table/inline drift, scopes options, and narrowly excludes other tools", () => {
    expect(documentedFlagErrors("## Grid\n| `--gutterx` | spacing |", flags)).toHaveLength(1);
    expect(documentedFlagErrors("## Render\nUse `--gutter`.", flags)).toHaveLength(1);
    expect(documentedFlagErrors("## Grid\n### Options\nUse --gutter.\n## Render\nUse `--gutter`.", flags)).toHaveLength(1);
    expect(documentedFlagErrors("## Render and grid\nUse `--gutter`.", flags)).toEqual([]);
    expect(documentedFlagErrors("# Render\n## Render and grid\nUse `--gutter`.", flags)).toEqual([]);
    expect(documentedFlagErrors("| Command | Option |\n| `grid` | `--gutter` |\n| | `--gutterx` |", flags)).toHaveLength(1);
    expect(documentedFlagErrors("## Render\n| `render` / `grid` | `--gutter` |", flags)).toEqual([]);
    expect(documentedFlagErrors("Use `--gutterx` without a heading.", flags)).toHaveLength(1);
    for (const [command, flag] of [["grid", "--gutter"], ["nmr", "--name"], ["render", "--bond-length"]] as const) {
      const removed = new Map(flags);
      removed.set(command, new Set([...flags.get(command)!].filter((option) => option !== flag)));
      expect(documentedFlagErrors(`## ${command}\n| \`${flag}\` | option |`, removed)).toHaveLength(1);
    }
    const examples = [
      "```sh", "git clone --depth 1 repo", "node --version",
      "claude mcp add --transport stdio chemdraft -- pnpm -s --dir checkout chemdraft-mcp",
      "codex mcp add chemdraft -- pnpm -s --dir checkout chemdraft-mcp",
      'pnpm -s --filter package --dir "path with spaces" chemdraft render --width 600', "```",
      '`["-s", "--dir", "checkout", "chemdraft-mcp"]`', "Use `--` as a separator."
    ].join("\r\n");
    expect(documentedFlagErrors(examples, flags)).toEqual([]);
    expect(documentedFlagErrors("## Render\n`pnpm -s --dir checkout chemdraft render --dir bad`", flags)).toHaveLength(1);
    expect(documentedFlagErrors("Use `--dir` here.", flags)).toHaveLength(1);
    expect(documentedFlagErrors("## Grid\r\n| `--gutterx` | spacing |", flags)).toHaveLength(1);
    expect(documentedFlagErrors("`pnpm -s --config.shell-emulator=true --dir checkout chemdraft render-document --document doc.json --out a.png`", flags)).toEqual([]);
    expect(documentedFlagErrors("`pnpm -s --config.shell-emulator=true --dir checkout chemdraft render --document doc.json`", flags)).toHaveLength(1);
  });

  it("detects drift and continuations without executing examples", () => {
    const renderFlags = flags.get("render")!;
    const testCommands = new Map([["render", renderFlags]]);
    expect(invocationErrors("pnpm -s chemdraft missing --help", testCommands)).toHaveLength(1);
    expect(invocationErrors("pnpm -s chemdraft render --removed-flag 3", testCommands)).toHaveLength(1);
    expect(invocationErrors("pnpm -s chemdraft render '--removed-flag' 3", testCommands)).toHaveLength(1);
    for (const continuation of ["\\", "`", "^"]) {
      expect(invocationErrors(`pnpm -s chemdraft render ${continuation}\n --removed-flag 3`, testCommands)).toHaveLength(1);
    }
    const removed = new Map([["render", new Set([...renderFlags].filter((flag) => flag !== "--width"))]]);
    expect(invocationErrors("pnpm -s chemdraft render --width 600", removed)).toHaveLength(1);
    expect(invocationErrors("pnpm -s --dir \"path with spaces\" chemdraft render --smiles 'C#N' --width 600", testCommands)).toEqual([]);
    expect(invocationErrors("pnpm -s chemdraft render --", testCommands)).toEqual([]);
    expect(invocationErrors("codex mcp add chemdraft -- pnpm -s --dir checkout chemdraft-mcp", testCommands)).toEqual([]);
    expect(codeBlocks("~~~sh\nchemdraft render --help\n~~~\n")).toEqual(["chemdraft render --help"]);
    expect(frontmatter("---\r\nname: chemdraft\r\ndescription: hello\r\n---\r\n".replace(/\r\n/g, "\n"))).toEqual({ name: "chemdraft", description: "hello" });
  });
});
