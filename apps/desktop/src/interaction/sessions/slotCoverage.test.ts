// @vitest-environment node
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { readMainWindowSources } from "../../testSupport/mainWindowSources";
import { SESSION_FAMILY_MACHINE_REFS, SESSION_FAMILY_REFS } from "./families";

/**
 * Every gesture-shaped ref of the main window is accounted for: a session family, a session machine,
 * or a listed exception with its reason. A slot that enters `MainWindow()` without joining the registry
 * would otherwise go unnoticed by every derived list (hover, Undo and Redo, lost capture, tab cleanup,
 * foreign writes).
 *
 * This test reads source because no runtime list of `MainWindow()`'s refs exists and the type checker
 * cannot tie a new `useRef` to the family union. It reads the main window's source only through
 * readMainWindowSources(), so it also reads the split-out files; another file is read only to resolve
 * a slot type imported from a relative path.
 *
 * A gesture-shaped ref is a `const <name> = useRef...(...)` directly in the body of the function
 * declaration `MainWindow` whose slot type has a field `pointerId` or `startDocument`. The slot type is
 * the type argument; else, when the one argument is the first name of `const [x, ...] = useState<T>(...)`
 * in that body, `T`; else none. Fields are those of the value type as instantiated: a type literal's own
 * property names (literal-valued computed names included); a union's, intersection's or parenthesized
 * type's members together; `Pick<T, K>`: `K`'s string literals; `Omit<T, K>`: `T`'s less those (a key
 * alias resolves where it is declared, its parameters bound); `Partial`, `Required`, `Readonly` or
 * `NonNullable` of `T`: `T`'s; another reference: its declaration's, type parameters bound to the
 * arguments, found in the joined source (interfaces: members and identifier heritage) or, for a name
 * imported from a relative path (`./x.js` is `x.ts` or `x.tsx`; named or default), through that module's
 * exports (merged interfaces there count together). Other library or package types, and anything else,
 * have none. This covers these declaration forms, not every type.
 */

/** Gesture-shaped refs that are not session slots, and why. */
const NOT_A_SESSION_SLOT: Readonly<Record<string, string>> = {
  webPaletteDragRef: "drags a floating tool palette; it previews nothing in the drawing",
  pendingObjectTransformPreviewRef: "the next CSS transform frame of a transform drag; clearObjectTransformPreview clears it",
  retainedObjectMoveRef: "the retained DOM preview of an object move; clearObjectTransformPreview clears it",
  liveInputMarkMovesRef: "marks a typed rotation or stretch preview moved; the two typed entries are the sessions",
  badgePressRef: "a press on a bond stereo badge; it holds no preview and no start document",
  tableColumnHoldRef: "a table column edge press, for the one-gesture gate only; its preview is tableResizePreview, " +
    "which never enters the document, and TableColumnResizers owns its drag and cancel (R-HD-03a round 5)",
  textDragOutPressRef: "a Text tool press that may still drag out the box its click already committed; it holds no " +
    "preview and no start document. Past the drag threshold the drag-out is the text-resize family's drawn slot " +
    "(beginTextDragOut); before that, endTextDragOut or cancelTextDragOut ends the press on its release, the next " +
    "press, lost capture, blur, Escape, a write to the box, or the box's editor closing (as a tab switch closes it)"
};

const FAMILY_REFS: readonly string[] = Object.values(SESSION_FAMILY_REFS);
const MACHINE_REFS: readonly string[] = [...new Set(Object.values(SESSION_FAMILY_MACHINE_REFS))];

const GESTURE_FIELDS = ["pointerId", "startDocument"];

/** One newline-normalized copy of the main window's source. */
const corpus = readMainWindowSources().replace(/\r\n?/g, "\n");

/** The folder the main window's own imports resolve against (repository root under vitest). */
const sourceFolder = () => path.resolve(process.cwd(), "apps", "desktop", "src");

// ── Source reading ─────────────────────────────────────────────────────────────────────────────────

function parse(fileName: string, text: string, kind: ts.ScriptKind): ts.SourceFile {
  const tree = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const diagnostics = (tree as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (!Array.isArray(diagnostics)) throw new Error("The TypeScript parser did not expose parseDiagnostics");
  const first = diagnostics[0];
  if (first) {
    const line = tree.getLineAndCharacterOfPosition(first.start ?? 0).line + 1;
    throw new Error(`${fileName} does not parse on line ${line}: ${ts.flattenDiagnosticMessageText(first.messageText, "\n")}`);
  }
  return tree;
}

function nodes<T extends ts.Node>(scope: ts.Node, kind: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  function visit(node: ts.Node) {
    if (kind(node)) found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(scope);
  return found;
}

const named = (node: ts.Node | undefined, name: string): boolean =>
  !!node && ts.isIdentifier(node) && node.text === name;

const callNamed = (node: ts.Node | undefined, name: string): node is ts.CallExpression =>
  !!node && ts.isCallExpression(node) && named(node.expression, name) && !node.questionDotToken;

type TypeDeclaration = ts.TypeAliasDeclaration | ts.InterfaceDeclaration;

/** One parsed file a type is looked up in: the joined source, or a relatively imported module. */
interface ModuleScope {
  tree: ts.SourceFile;
  /** Its absolute path; a placeholder for the joined source. */
  file: string;
  /** The folder its relative imports resolve against. */
  folder: string;
  /** The joined main-window source, where a name declared twice is an error. */
  joined: boolean;
  declarations: Map<string, TypeDeclaration[]>;
}

function moduleScope(tree: ts.SourceFile, file: string, folder: string, joined: boolean): ModuleScope {
  const declarations = new Map<string, TypeDeclaration[]>();
  for (const declaration of nodes(tree, (node): node is TypeDeclaration =>
    ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node))) {
    const list = declarations.get(declaration.name.text);
    if (list) list.push(declaration);
    else declarations.set(declaration.name.text, [declaration]);
  }
  return { tree, file, folder, joined, declarations };
}

/** A type argument bound to a type parameter, resolved where it was written. */
interface Binding {
  node: ts.TypeNode;
  context: Context;
}

interface Context {
  scope: ModuleScope;
  env: ReadonlyMap<string, Binding | undefined>;
  /** Declarations being resolved on this path: a cycle resolves to nothing. */
  visiting: ReadonlySet<ts.Node>;
  /** Modules read for this resolution, by absolute path. */
  modules: Map<string, ModuleScope | undefined>;
  /** A module's text by absolute path, or undefined when there is no such file. */
  read: (file: string) => string | undefined;
}

/** A type name's declarations (one, or the parts of a merged interface) and the module they are in. */
interface Resolved {
  declarations: readonly TypeDeclaration[];
  scope: ModuleScope;
}

const UNWRAPPING = new Set(["Partial", "Required", "Readonly", "NonNullable"]);

/** A member's name: an identifier, a string or numeric literal, or a computed name holding one. */
function memberName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name) && (ts.isStringLiteralLike(name.expression) || ts.isNumericLiteral(name.expression))) {
    return name.expression.text;
  }
  return undefined;
}

function memberNames(members: ts.NodeArray<ts.TypeElement>): string[] {
  return members.flatMap(member => {
    const name = (ts.isPropertySignature(member) || ts.isMethodSignature(member)) ? memberName(member.name) : undefined;
    return name === undefined ? [] : [name];
  });
}

/**
 * The string literals of a key type: a literal, a union of them, a type parameter bound to one, or a
 * type alias of one, resolved where it is declared with its own parameters bound.
 */
function stringLiterals(type: ts.TypeNode, context: Context): string[] {
  if (ts.isParenthesizedTypeNode(type)) return stringLiterals(type.type, context);
  if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) return [type.literal.text];
  if (ts.isUnionTypeNode(type)) return type.types.flatMap(member => stringLiterals(member, context));
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const name = type.typeName.text;
    if (context.env.has(name)) {
      const binding = context.env.get(name);
      return binding ? stringLiterals(binding.node, binding.context) : [];
    }
    const resolved = resolveName(name, context);
    const alias = resolved?.declarations.length === 1 ? resolved.declarations[0] : undefined;
    if (!resolved || !alias || !ts.isTypeAliasDeclaration(alias) || context.visiting.has(alias)) return [];
    return stringLiterals(alias.type, bound(resolved, alias, type.typeArguments ?? [], context));
  }
  return [];
}

function fieldsOf(type: ts.TypeNode, context: Context): Set<string> {
  if (ts.isParenthesizedTypeNode(type)) return fieldsOf(type.type, context);
  if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) {
    return new Set(type.types.flatMap(member => [...fieldsOf(member, context)]));
  }
  if (ts.isTypeLiteralNode(type)) return new Set(memberNames(type.members));
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    return referenceFields(type.typeName.text, type.typeArguments ?? [], context);
  }
  return new Set();
}

function referenceFields(name: string, args: readonly ts.TypeNode[], context: Context): Set<string> {
  if (context.env.has(name)) {
    const binding = context.env.get(name);
    return binding ? fieldsOf(binding.node, binding.context) : new Set();
  }
  if (name === "Pick" && args.length === 2) return new Set(stringLiterals(args[1]!, context));
  if (name === "Omit" && args.length === 2) {
    const omitted = new Set(stringLiterals(args[1]!, context));
    return new Set([...fieldsOf(args[0]!, context)].filter(field => !omitted.has(field)));
  }
  if (UNWRAPPING.has(name) && args.length === 1) return fieldsOf(args[0]!, context);
  const resolved = resolveName(name, context);
  return resolved ? declarationFields(resolved, args, context) : new Set();
}

/** A name as seen from `context`: declared in its module, else imported there from a relative path. */
function resolveName(name: string, context: Context): Resolved | undefined {
  const local = context.scope.declarations.get(name);
  if (local) return { declarations: checked(context.scope, name, local), scope: context.scope };
  return importedDeclaration(context.scope, name, context);
}

/**
 * Two or more declarations of a name: an error in the joined source; in an imported module, the parts
 * of a merged interface, which TypeScript allows.
 */
function checked(scope: ModuleScope, name: string, found: readonly TypeDeclaration[]): readonly TypeDeclaration[] {
  if (found.length > 1 && (scope.joined || !found.every(ts.isInterfaceDeclaration))) {
    throw new Error(`slot type ${name} is declared ${found.length} times`);
  }
  return found;
}

/** The context a declaration's body is read in: its own module, its type parameters bound to `args`. */
function bound(resolved: Resolved, declaration: TypeDeclaration, args: readonly ts.TypeNode[], argContext: Context): Context {
  const env = new Map<string, Binding | undefined>();
  const context: Context = { ...argContext, scope: resolved.scope, env,
    visiting: new Set([...argContext.visiting, ...resolved.declarations]) };
  (declaration.typeParameters ?? []).forEach((parameter, index) => {
    const arg = args[index];
    env.set(parameter.name.text, arg ? { node: arg, context: argContext }
      : parameter.default ? { node: parameter.default, context } : undefined);
  });
  return context;
}

function declarationFields(resolved: Resolved, args: readonly ts.TypeNode[], argContext: Context): Set<string> {
  if (resolved.declarations.some(declaration => argContext.visiting.has(declaration))) return new Set();
  const fields = new Set<string>();
  for (const declaration of resolved.declarations) {
    const context = bound(resolved, declaration, args, argContext);
    if (ts.isTypeAliasDeclaration(declaration)) {
      for (const field of fieldsOf(declaration.type, context)) fields.add(field);
      continue;
    }
    for (const field of memberNames(declaration.members)) fields.add(field);
    for (const clause of declaration.heritageClauses ?? []) {
      for (const heritage of clause.types) {
        if (!ts.isIdentifier(heritage.expression)) continue;
        for (const field of referenceFields(heritage.expression.text, heritage.typeArguments ?? [], context)) fields.add(field);
      }
    }
  }
  return fields;
}

const isRelative = (specifier: string) => specifier.startsWith("./") || specifier.startsWith("../");

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some(modifier => modifier.kind === kind);

/** A relative specifier's module: `./x.js` is `x.ts` or `x.tsx`, as TypeScript resolves it. */
function readModule(folder: string, specifier: string, context: Context): ModuleScope | undefined {
  const base = path.resolve(folder, ...specifier.split("/"));
  const candidates = /\.js$/.test(base) ? [base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx")]
    : /\.tsx?$/.test(base) ? [base]
      : [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")];
  const file = candidates.find(candidate => context.read(candidate) !== undefined);
  if (!file) return undefined;
  if (!context.modules.has(file)) {
    const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    context.modules.set(file, moduleScope(parse(path.basename(file), context.read(file)!, kind), file, path.dirname(file), false));
  }
  return context.modules.get(file);
}

/** The declaration a relative import names (a named or a default import), read through that module's exports. */
function importedDeclaration(scope: ModuleScope, name: string, context: Context, seen = new Set<string>()): Resolved | undefined {
  for (const statement of scope.tree.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    let exported: string | undefined;
    if (clause?.name?.text === name) exported = "default";
    else if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      const element = clause.namedBindings.elements.find(item => item.name.text === name);
      if (element) exported = (element.propertyName ?? element.name).text;
    }
    if (exported === undefined || !isRelative(statement.moduleSpecifier.text)) continue;
    const target = readModule(scope.folder, statement.moduleSpecifier.text, context);
    return target ? exportedDeclaration(target, exported, context, seen) : undefined;
  }
  return undefined;
}

/** A module-level name of `scope`: a top-level declaration, else a name it imports. */
function topLevelDeclaration(scope: ModuleScope, name: string, context: Context, seen: Set<string>): Resolved | undefined {
  const own = (scope.declarations.get(name) ?? []).filter(declaration => declaration.parent === scope.tree);
  if (own.length) return { declarations: checked(scope, name, own), scope };
  return importedDeclaration(scope, name, context, seen);
}

/**
 * What a module exports as `name` ("default" for its default export): an exported declaration, a
 * local export list (`export { State as DragState }`, `export default State`), or a relative re-export.
 */
function exportedDeclaration(scope: ModuleScope, name: string, context: Context, seen: Set<string>): Resolved | undefined {
  const key = `${scope.file}\n${name}`;
  if (seen.has(key)) return undefined;
  seen.add(key);
  const own = name === "default"
    ? scope.tree.statements.filter((statement): statement is TypeDeclaration =>
      (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      hasModifier(statement, ts.SyntaxKind.ExportKeyword) && hasModifier(statement, ts.SyntaxKind.DefaultKeyword))
    : (scope.declarations.get(name) ?? []).filter(declaration => declaration.parent === scope.tree &&
      hasModifier(declaration, ts.SyntaxKind.ExportKeyword) && !hasModifier(declaration, ts.SyntaxKind.DefaultKeyword));
  if (own.length) return { declarations: checked(scope, name, own), scope };
  for (const statement of scope.tree.statements) {
    let local: string | undefined;
    if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause &&
        ts.isNamedExports(statement.exportClause)) {
      const element = statement.exportClause.elements.find(item => item.name.text === name);
      if (element) local = (element.propertyName ?? element.name).text;
    } else if (name === "default" && ts.isExportAssignment(statement) && !statement.isExportEquals &&
        ts.isIdentifier(statement.expression)) {
      local = statement.expression.text;
    }
    if (local !== undefined) return topLevelDeclaration(scope, local, context, seen);
  }
  for (const statement of scope.tree.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier) ||
        !isRelative(statement.moduleSpecifier.text)) continue;
    const clause = statement.exportClause;
    let original: string | undefined;
    if (!clause) original = name === "default" ? undefined : name;
    else if (ts.isNamedExports(clause)) {
      const element = clause.elements.find(item => item.name.text === name);
      original = element ? (element.propertyName ?? element.name).text : undefined;
    }
    if (original === undefined) continue;
    const target = readModule(scope.folder, statement.moduleSpecifier.text, context);
    const found = target && exportedDeclaration(target, original, context, seen);
    if (found) return found;
  }
  return undefined;
}

/** A file's text from disk, or undefined when it is not a file. */
const readFromDisk = (file: string): string | undefined =>
  existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : undefined;

/**
 * Each gesture-shaped `useRef` directly in the body of `MainWindow`, in source order. `extraModules`
 * adds modules a mutation row imports, by path relative to apps/desktop/src with "/", ahead of the disk.
 */
function gestureShapedRefs(text: string, extraModules: Readonly<Record<string, string>> = {}): string[] {
  const tree = parse("main-window-sources.tsx", text, ts.ScriptKind.TSX);
  const owners = nodes(tree, ts.isFunctionDeclaration).filter(fn => named(fn.name, "MainWindow"));
  if (owners.length !== 1 || !owners[0]!.body) throw new Error(`MainWindow is declared ${owners.length} times`);
  const body = owners[0]!.body!;
  const declarations = body.statements.flatMap(statement =>
    ts.isVariableStatement(statement) && statement.declarationList.flags & ts.NodeFlags.Const
      ? [...statement.declarationList.declarations] : []);
  const stateTypes = new Map<string, ts.TypeNode>();
  for (const declaration of declarations) {
    const first = ts.isArrayBindingPattern(declaration.name) ? declaration.name.elements[0] : undefined;
    const init = declaration.initializer;
    if (first && ts.isBindingElement(first) && ts.isIdentifier(first.name) && callNamed(init, "useState") &&
        init.typeArguments?.length === 1) stateTypes.set(first.name.text, init.typeArguments[0]!);
  }
  const folder = sourceFolder();
  const context: Context = {
    scope: moduleScope(tree, "<main window sources>", folder, true),
    env: new Map(),
    visiting: new Set(),
    modules: new Map(),
    read: file => {
      const relative = path.relative(folder, file).split(path.sep).join("/");
      return Object.hasOwn(extraModules, relative) ? extraModules[relative] : readFromDisk(file);
    }
  };
  return declarations.flatMap(declaration => {
    const init = declaration.initializer;
    if (!ts.isIdentifier(declaration.name) || !callNamed(init, "useRef")) return [];
    const [only] = init.arguments;
    const slotType = init.typeArguments?.length === 1 ? init.typeArguments[0]
      : init.arguments.length === 1 && only && ts.isIdentifier(only) ? stateTypes.get(only.text) : undefined;
    if (!slotType) return [];
    const fields = fieldsOf(slotType, context);
    return GESTURE_FIELDS.some(field => fields.has(field)) ? [declaration.name.text] : [];
  });
}

function unknownRefs(
  text: string,
  exceptions: Readonly<Record<string, string>> = NOT_A_SESSION_SLOT,
  extraModules: Readonly<Record<string, string>> = {}
): string[] {
  return gestureShapedRefs(text, extraModules).filter(name =>
    !FAMILY_REFS.includes(name) && !MACHINE_REFS.includes(name) && !Object.keys(exceptions).includes(name));
}

const missingFrom = (text: string, refs: readonly string[]): string[] => {
  const shaped = new Set(gestureShapedRefs(text));
  return refs.filter(name => !shaped.has(name));
};

function exceptionProblems(text: string, exceptions: Readonly<Record<string, string>>): string[] {
  const shaped = new Set(gestureShapedRefs(text));
  return Object.entries(exceptions).flatMap(([name, reason]) => {
    const problems: string[] = [];
    if (!shaped.has(name)) problems.push(`${name}: not a gesture-shaped ref`);
    else if (FAMILY_REFS.includes(name)) problems.push(`${name}: is a session family`);
    else if (MACHINE_REFS.includes(name)) problems.push(`${name}: is a session machine`);
    if (!reason.trim()) problems.push(`${name}: no reason`);
    return problems;
  });
}

/** Replace the one occurrence of `oldText` in `text`. Fails the row unless there is exactly one. */
function replaceOnce(text: string, oldText: string, newText: string): string {
  expect(text.split(oldText).length - 1, `occurrences of ${JSON.stringify(oldText)}`).toBe(1);
  return text.replace(oldText, () => newText);
}

const insertBefore = (text: string, anchor: string, line: string): string => replaceOnce(text, anchor, `${line}\n${anchor}`);

const PATH_DRAW = "  const pathArtDrawRef = useRef<PathArtDrawState | null>(null);";
const PALETTE_MODE = "type PaletteMode = \"floating\" | \"hidden\";";
const MACHINE_IMPORT = "import { DRAG_THRESHOLDS, initialInteractionState, interactionReducer, type InteractionState } " +
  "from \"./interaction/machine\";";

const UNKNOWN_SLOT_MESSAGE = "Add the slot's family to SessionFamilyId and SESSION_FAMILY_ORDER, its ref to " +
  "SESSION_FAMILY_REFS, its traits to SESSION_FAMILY_TRAITS and its ref to the interactionSessions binding, " +
  "or list it in NOT_A_SESSION_SLOT with the reason";

// ── Rows ───────────────────────────────────────────────────────────────────────────────────────────

describe("session slot coverage", () => {
  it("every gesture-shaped ref in the main window is a session family, a session machine or a listed exception", () => {
    expect(unknownRefs(corpus), UNKNOWN_SLOT_MESSAGE).toEqual([]);
  });

  it("every session family's ref is a gesture-shaped ref of the main window", () => {
    expect(FAMILY_REFS).toHaveLength(28);
    expect(missingFrom(corpus, FAMILY_REFS)).toEqual([]);
  });

  it("every session machine's ref is a gesture-shaped ref of the main window", () => {
    expect(MACHINE_REFS).toHaveLength(7);
    expect(missingFrom(corpus, MACHINE_REFS)).toEqual([]);
  });

  it("every listed exception is a gesture-shaped ref, not a family or machine, with a reason", () => {
    expect(exceptionProblems(corpus, NOT_A_SESSION_SLOT)).toEqual([]);
  });
});

describe("session slot coverage on mutated source", () => {
  it("fails for a new inline-typed pointer slot", () => {
    const mutated = insertBefore(corpus, PATH_DRAW, "  const extraGestureDragRef = useRef<{ pointerId: number } | null>(null);");
    expect(unknownRefs(mutated)).toEqual(["extraGestureDragRef"]);
    const computed = insertBefore(mutated, PATH_DRAW, "  const extraComputedDragRef = useRef<{ [\"pointerId\"]: number } | null>(null);");
    expect(unknownRefs(computed)).toEqual(["extraGestureDragRef", "extraComputedDragRef"]);
  });

  it("fails for a new slot typed by a named state", () => {
    const typed = insertBefore(corpus, PALETTE_MODE, "type ExtraPreviewState = { startDocument: ChemDraftDocument };");
    const mutated = insertBefore(typed, PATH_DRAW, "  const extraPreviewRef = useRef<ExtraPreviewState | undefined>(undefined);");
    expect(unknownRefs(mutated)).toEqual(["extraPreviewRef"]);
  });

  it("fails for a new slot whose state comes from useState", () => {
    const mutated = insertBefore(corpus, "  moleculeStyleOverridePromptRef.current = moleculeStyleOverridePrompt;",
      "  const extraPromptRef = useRef(moleculeStyleOverridePrompt);");
    expect(unknownRefs(mutated)).toEqual(["extraPromptRef"]);
  });

  it("fails for a new slot typed through a generic", () => {
    const tape = insertBefore(corpus, PATH_DRAW, "  const extraTapeRef = useRef<Pick<TapeMeasureDragState, \"pointerId\"> | null>(null);");
    const mutated = insertBefore(tape, PATH_DRAW, "  const extraObjectIdRef = useRef<Pick<ObjectDragState, \"objectId\"> | null>(null);");
    expect(unknownRefs(mutated)).toEqual(["extraTapeRef"]);
    const aliased = insertBefore(mutated, PALETTE_MODE, "type PointerKey = \"pointerId\";");
    const picked = insertBefore(aliased, PATH_DRAW, "  const extraKeyRef = useRef<Pick<TapeMeasureDragState, PointerKey> | null>(null);");
    const omitted = insertBefore(picked, PATH_DRAW, "  const extraOmitRef = useRef<Omit<{ pointerId: number }, PointerKey> | null>(null);");
    expect(unknownRefs(omitted)).toEqual(["extraTapeRef", "extraKeyRef"]);
  });

  it("fails for a new slot typed by an imported type", () => {
    const mutated = insertBefore(corpus, PATH_DRAW, "  const extraMachineRef = useRef<InteractionState>(initialInteractionState());");
    expect(unknownRefs(mutated)).toEqual(["extraMachineRef"]);
  });

  it("fails for a new slot typed by a renamed export imported through a .js specifier", () => {
    const extraModule = "type State = { pointerId: number };\nexport type { State as ExtraDragState };\n";
    const imported = insertBefore(corpus, MACHINE_IMPORT, "import type { ExtraDragState } from \"./interaction/extraDragState.js\";");
    const mutated = insertBefore(imported, PATH_DRAW, "  const extraRenamedRef = useRef<ExtraDragState | null>(null);");
    expect(unknownRefs(mutated, NOT_A_SESSION_SLOT, { "interaction/extraDragState.ts": extraModule })).toEqual(["extraRenamedRef"]);
  });

  it("fails when a family's ref stops looking like a slot", () => {
    const mutated = replaceOnce(corpus, "useRef<TapeMeasureDragState | null>(null)", "useRef<number | null>(null)");
    expect(missingFrom(mutated, FAMILY_REFS)).toEqual(["tapeMeasureDragRef"]);
  });

  it("fails when a machine's ref stops looking like a slot", () => {
    const mutated = replaceOnce(corpus, "marqueeMachineRef = useRef<InteractionState>(initialInteractionState())",
      "marqueeMachineRef = useRef<number>(0)");
    expect(missingFrom(mutated, MACHINE_REFS)).toEqual(["marqueeMachineRef"]);
  });

  it("fails for a stale exception", () => {
    const mutated = replaceOnce(corpus, "{ badge: SVGGElement; pointerId: number }", "{ badge: SVGGElement }");
    expect(exceptionProblems(mutated, NOT_A_SESSION_SLOT)).toEqual(["badgePressRef: not a gesture-shaped ref"]);
  });

  it("throws for a slot type declared twice", () => {
    const mutated = insertBefore(corpus, PALETTE_MODE, "type TapeMeasureDragState = { pointerId: number };");
    expect(() => gestureShapedRefs(mutated)).toThrow(/^slot type TapeMeasureDragState is declared 2 times$/);
  });

  it("fails for an exception that is a session family", () => {
    expect(exceptionProblems(corpus, { ...NOT_A_SESSION_SLOT, tapeMeasureDragRef: "a drag" }))
      .toEqual(["tapeMeasureDragRef: is a session family"]);
  });

  it("fails for an exception that is a session machine", () => {
    expect(exceptionProblems(corpus, { ...NOT_A_SESSION_SLOT, marqueeMachineRef: "a machine" }))
      .toEqual(["marqueeMachineRef: is a session machine"]);
  });

  it("fails for an exception with a blank reason", () => {
    expect(exceptionProblems(corpus, { ...NOT_A_SESSION_SLOT, badgePressRef: "  " }))
      .toEqual(["badgePressRef: no reason"]);
  });
});

describe("session slot coverage control", () => {
  it("does not count a pointer id one level down", () => {
    expect(gestureShapedRefs(corpus)).not.toContain("objectDragSaveStatusRef");
    const promoted = replaceOnce(corpus, "objectDragSaveStatusRef = useRef<{ drag: ObjectDragState; status: string } | undefined>",
      "objectDragSaveStatusRef = useRef<{ drag: ObjectDragState; status: string; pointerId: number } | undefined>");
    expect(gestureShapedRefs(promoted)).toContain("objectDragSaveStatusRef");
  });
});
