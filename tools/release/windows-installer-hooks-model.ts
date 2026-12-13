// A model of the NSIS installer hooks in apps/desktop/src-tauri/windows/installer-hooks.nsh, for tests
// that run on any host (makensis is not needed). It is the interpreter
// apps/desktop/src/windowsAssociationQuoting.test.ts carries, with the same semantics, so tests outside
// apps/desktop can run the hook's real text. Keep the two in step until that test imports this module.
import { readFileSync } from "node:fs";

export const hook = readFileSync(
  new URL("../../apps/desktop/src-tauri/windows/installer-hooks.nsh", import.meta.url),
  "utf8",
);

export const macroBody = (name: string) =>
  hook.match(new RegExp(`!macro ${name}(?:[ \\t]+[^\\n]*)?\\n([\\s\\S]*?)!macroend`))?.[1] ?? "";

// ---------------------------------------------------------------------------------------------
// A small interpreter for the NSIS subset the hook uses, over an in-memory registry with separate
// HKCU and HKLM hives. HKCR is their merged view (a key in HKCU shadows the same key in HKLM), and
// SHCTX is HKLM for an all-users install and HKCU for a per-user one. It runs the hook's own text, so
// test scenarios exercise the real logic. Macro parameters and defines are substituted as text,
// as makensis does, and the !if/!else/!endif lines in a macro are then resolved against them;
// LogicLib's If and Do blocks are parsed into a tree. Tauri's APP_ASSOCIATE and APP_UNASSOCIATE (FileAssociation.nsh, Tauri CLI 2.11.2) and the
// install and uninstall sections around the hooks are modeled in JS.
// ---------------------------------------------------------------------------------------------

export type RegKey = { name: string; values: Map<string, { name: string; data: string }> };

export class Hive {
  keys = new Map<string, RegKey>();

  private norm(path: string) {
    return path.replace(/\\+$/, "").toLowerCase();
  }

  key(path: string) {
    return this.keys.get(this.norm(path));
  }

  ensure(path: string) {
    const parts = path.split("\\");
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join("\\");
      if (!this.keys.has(this.norm(sub))) this.keys.set(this.norm(sub), { name: sub, values: new Map() });
    }
    return this.key(path)!;
  }

  read(path: string, name: string) {
    return this.key(path)?.values.get(name.toLowerCase())?.data;
  }

  write(path: string, name: string, data: string) {
    this.ensure(path).values.set(name.toLowerCase(), { name, data });
  }

  deleteValue(path: string, name: string) {
    this.key(path)?.values.delete(name.toLowerCase());
  }

  subkeys(path: string) {
    const prefix = `${this.norm(path)}\\`;
    return [...this.keys.values()]
      .filter((key) => this.norm(key.name).startsWith(prefix) && !this.norm(key.name).slice(prefix.length).includes("\\"))
      .map((key) => key.name.slice(prefix.length));
  }

  deleteKey(path: string, ifEmpty = false) {
    const key = this.key(path);
    if (!key) return;
    if (ifEmpty && (key.values.size > 0 || this.subkeys(path).length > 0)) return;
    const prefix = `${this.norm(path)}\\`;
    for (const name of [...this.keys.keys()]) {
      if (name === this.norm(path) || name.startsWith(prefix)) this.keys.delete(name);
    }
  }
}

// The template's INSTALLMODE; `both` adds MultiUser.nsh's runtime choice.
export type InstallMode = "currentUser" | "perMachine" | "both:AllUsers" | "both:CurrentUser";

const CLASSES = "Software\\Classes\\";

// One machine as seen by the account running the installer. Its own methods address SHCTX.
export class Registry {
  hkcu = new Hive();
  hklm = new Hive();

  constructor(readonly mode: InstallMode = "currentUser") {}

  get allUsers() {
    return this.mode === "perMachine" || this.mode === "both:AllUsers";
  }

  get shctx() {
    return this.allUsers ? this.hklm : this.hkcu;
  }

  hive(root: string) {
    if (root === "SHCTX") return this.shctx;
    if (root === "HKCU") return this.hkcu;
    if (root === "HKLM") return this.hklm;
    throw new Error(`Unexpected registry root ${root}`);
  }

  // HKCR: a key this user has in HKCU\Software\Classes shadows the machine's; subkeys are merged.
  classesKey(path: string) {
    return this.hkcu.key(CLASSES + path) ?? this.hklm.key(CLASSES + path);
  }

  classesSubkeys(path: string) {
    const names = new Map<string, string>();
    for (const name of [...this.hkcu.subkeys(CLASSES + path), ...this.hklm.subkeys(CLASSES + path)]) {
      if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    }
    return [...names.values()];
  }

  // The open command .chemdraft's owner has for everyone this scope serves: the machine's class for
  // an all-users install, the class this user sees (HKCR) for a per-user one.
  openCommand(progId: string) {
    const path = `${progId}\\shell\\open\\command`;
    return this.allUsers ? this.hklm.read(CLASSES + path, "") : this.classesKey(path)?.values.get("")?.data;
  }

  key(path: string) { return this.shctx.key(path); }
  ensure(path: string) { return this.shctx.ensure(path); }
  read(path: string, name: string) { return this.shctx.read(path, name); }
  write(path: string, name: string, data: string) { this.shctx.write(path, name, data); }
  deleteValue(path: string, name: string) { this.shctx.deleteValue(path, name); }
  deleteKey(path: string, ifEmpty = false) { this.shctx.deleteKey(path, ifEmpty); }
}

function tokenize(line: string) {
  const tokens: string[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i]!;
    if (c === " " || c === "\t") { i++; continue; }
    if (c === ";") break;
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let out = "";
      while (j < line.length && line[j] !== c) {
        if (line.startsWith('$\\"', j)) { out += '$\\"'; j += 3; continue; }
        out += line[j++];
      }
      tokens.push(out);
      i = j + 1;
      continue;
    }
    let j = i;
    while (j < line.length && line[j] !== " " && line[j] !== "\t") j++;
    tokens.push(line.slice(i, j));
    i = j;
  }
  return tokens;
}

type Cond = { join: "and" | "or"; negate: boolean; tokens: string[] };
type Block =
  | { kind: "if"; branches: Array<{ conds: Cond[]; body: Node[] }>; otherwise: Node[] }
  | { kind: "do"; body: Node[] };
type Node = { kind: "cmd"; tokens: string[]; raw: string } | Block;

// LogicLib's block macros, parsed into a tree.
function parse(lines: string[]) {
  const root: Node[] = [];
  const open: Array<{ block: Block; body: Node[] }> = [];
  const body = () => open[open.length - 1]?.body ?? root;
  const top = (kind: Block["kind"], raw: string) => {
    const entry = open[open.length - 1];
    if (entry?.block.kind !== kind) throw new Error(`Unbalanced ${raw}`);
    return entry as { block: Extract<Block, { kind: typeof kind }>; body: Node[] };
  };
  for (const raw of lines) {
    const tokens = tokenize(raw.trim());
    if (tokens.length === 0) continue;
    const [cmd, ...rest] = tokens;
    switch (cmd) {
      case "${If}":
      case "${IfNot}": {
        const branch = { conds: [{ join: "and" as const, negate: cmd === "${IfNot}", tokens: rest }], body: [] as Node[] };
        const block: Block = { kind: "if", branches: [branch], otherwise: [] };
        body().push(block);
        open.push({ block, body: branch.body });
        continue;
      }
      case "${AndIf}":
      case "${OrIf}": {
        const entry = top("if", raw) as { block: Extract<Block, { kind: "if" }> };
        entry.block.branches[entry.block.branches.length - 1]!.conds.push({ join: cmd === "${AndIf}" ? "and" : "or", negate: false, tokens: rest });
        continue;
      }
      case "${ElseIf}": {
        const entry = top("if", raw) as { block: Extract<Block, { kind: "if" }>; body: Node[] };
        const branch = { conds: [{ join: "and" as const, negate: false, tokens: rest }], body: [] as Node[] };
        entry.block.branches.push(branch);
        entry.body = branch.body;
        continue;
      }
      case "${Else}": {
        const entry = top("if", raw) as { block: Extract<Block, { kind: "if" }>; body: Node[] };
        entry.body = entry.block.otherwise;
        continue;
      }
      case "${EndIf}":
        top("if", raw);
        open.pop();
        continue;
      case "${Do}": {
        const block: Block = { kind: "do", body: [] };
        body().push(block);
        open.push({ block, body: block.body });
        continue;
      }
      case "${Loop}":
        top("do", raw);
        open.pop();
        continue;
      default:
        body().push({ kind: "cmd", tokens, raw: raw.trim() });
    }
  }
  if (open.length > 0) throw new Error("Unclosed LogicLib block");
  return root;
}

export type Build = { productName: string; progId: string; instDir: string };

export class Nsis {
  vars = new Map<string, string>();
  stack: string[] = [];
  error = false;
  notified = 0;
  steps = 0;
  macros = new Map<string, { params: string[]; body: string[] }>();

  constructor(readonly reg: Registry, readonly build: Build) {
    for (const match of hook.matchAll(/^Var\s+(\S+)/gm)) this.vars.set(match[1]!, "");
    for (const name of ["0", "1", "INSTDIR"]) this.vars.set(name, "");
    this.vars.set("INSTDIR", build.instDir);
    // MultiUser.nsh declares this only in `both` mode.
    if (reg.mode.startsWith("both:")) this.vars.set("MultiUser.InstallMode", reg.mode === "both:AllUsers" ? "AllUsers" : "CurrentUser");
    const macroDefs = hook.matchAll(/^!macro\s+(\S+)([^\n]*)\n([\s\S]*?)^!macroend/gm);
    for (const [, name, params, body] of macroDefs) {
      this.macros.set(name!, { params: params!.trim().split(/\s+/).filter(Boolean), body: body!.split("\n") });
    }
  }

  get uninstKey() {
    return uninstKey(this.build);
  }

  // Runtime string expansion: $\" and declared variables, longest name first, as makensis does.
  expand(s: string) {
    if (/\$\{/.test(s)) throw new Error(`Unexpanded define in ${s}`);
    let out = "";
    for (let i = 0; i < s.length; i++) {
      if (s.startsWith('$\\"', i)) { out += '"'; i += 2; continue; }
      if (s[i] === "$") {
        let end = i + 1;
        while (end < s.length && /[\w.]/.test(s[end]!)) end++;
        let matched = false;
        for (let stop = end; stop > i + 1; stop--) {
          const name = s.slice(i + 1, stop);
          if (this.vars.has(name)) { out += this.vars.get(name); i = stop - 1; matched = true; break; }
        }
        if (matched) continue;
      }
      out += s[i];
    }
    return out;
  }

  setVar(token: string, value: string) {
    const name = token.slice(1);
    if (!token.startsWith("$") || !this.vars.has(name)) throw new Error(`Undeclared variable ${token}`);
    this.vars.set(name, value);
  }

  get installMode() {
    return this.reg.mode.startsWith("both:") ? "both" : this.reg.mode;
  }

  // makensis's !if, !else [if] and !endif inside a macro body, after defines are substituted.
  preprocess(lines: string[]) {
    const out: string[] = [];
    const open: Array<{ parent: boolean; taken: boolean; active: boolean }> = [];
    const active = () => open.length === 0 || open[open.length - 1]!.active;
    const test = (tokens: string[], raw: string) => {
      if (tokens.length !== 3) throw new Error(`Unsupported directive ${raw}`);
      const [a, op, b] = tokens;
      if (op === "==") return a!.toLowerCase() === b!.toLowerCase();
      if (op === "!=") return a!.toLowerCase() !== b!.toLowerCase();
      throw new Error(`Unsupported directive ${raw}`);
    };
    for (const raw of lines) {
      const [cmd, ...rest] = tokenize(raw.trim());
      if (cmd === "!if") {
        const parent = active();
        const value = parent && test(rest, raw);
        open.push({ parent, taken: value, active: value });
      } else if (cmd === "!else") {
        const entry = open[open.length - 1];
        if (!entry) throw new Error(`Unbalanced ${raw}`);
        const value = rest[0] === "if" ? test(rest.slice(1), raw) : true;
        entry.active = entry.parent && !entry.taken && value;
        entry.taken ||= entry.active;
      } else if (cmd === "!endif") {
        if (!open.pop()) throw new Error(`Unbalanced ${raw}`);
      } else if (cmd?.startsWith("!") && cmd !== "!insertmacro") {
        throw new Error(`Unsupported directive ${raw}`);
      } else if (active()) {
        out.push(raw);
      }
    }
    if (open.length > 0) throw new Error("Unclosed !if");
    return out;
  }

  cond(tokens: string[]) {
    if (tokens.length === 1 && tokens[0] === "${Errors}") {
      // IfErrors checks and clears the error flag.
      const value = this.error;
      this.error = false;
      return value;
    }
    if (tokens.length !== 3) throw new Error(`Unsupported condition ${tokens.join(" ")}`);
    const [a, op, b] = tokens;
    const left = this.expand(a!);
    const right = this.expand(b!);
    const int = (value: string) => {
      if (!/^-?\d+$/.test(value)) throw new Error(`Not an integer: ${value}`);
      return Number(value);
    };
    switch (op) {
      case "==": return left.toLowerCase() === right.toLowerCase();
      case "!=": return left.toLowerCase() !== right.toLowerCase();
      case "S==": return left === right;
      case "S!=": return left !== right;
      case "=": return int(left) === int(right);
      case "<>": return int(left) !== int(right);
      case "<": return int(left) < int(right);
      case ">": return int(left) > int(right);
      case "<=": return int(left) <= int(right);
      case ">=": return int(left) >= int(right);
      default: throw new Error(`Unsupported condition ${tokens.join(" ")}`);
    }
  }

  // Inserts a macro: parameters and defines are replaced as text before the lines are parsed.
  run(macro: string, args: string[] = []) {
    const def = this.macros.get(macro);
    if (!def) {
      if (macro === "SetContext") return;
      if (macro === "UPDATEFILEASSOC") { this.notified++; return; }
      throw new Error(`Unknown macro ${macro}`);
    }
    if (args.length !== def.params.length) throw new Error(`${macro} expects ${def.params.length} arguments`);
    const defines: Record<string, string> = {
      MAINBINARYNAME: "chemdraft",
      INSTALLMODE: this.installMode,
      UNINSTKEY: this.uninstKey,
      CHEMDRAFT_ASSOCIATION_PROGID: this.build.progId,
      ...Object.fromEntries(def.params.map((param, index) => [param, args[index]!])),
    };
    const lines = def.body.map((line) => line.replace(/\$\{([A-Za-z_]\w*)\}/g, (whole, name: string) => defines[name] ?? whole));
    if (this.exec(parse(this.preprocess(lines))) === "exit") throw new Error(`\${ExitDo} outside a loop in ${macro}`);
  }

  exec(nodes: Node[]): "exit" | undefined {
    for (const node of nodes) {
      if (node.kind === "if") {
        const branch = node.branches.find((candidate) => candidate.conds.reduce<boolean | undefined>((value, cond) => {
          const result = this.cond(cond.tokens) !== cond.negate;
          if (value === undefined) return result;
          return cond.join === "and" ? value && result : value || result;
        }, undefined));
        if (this.exec(branch ? branch.body : node.otherwise) === "exit") return "exit";
      } else if (node.kind === "do") {
        while (this.exec(node.body) !== "exit") {
          if (++this.steps > 10_000) throw new Error("Runaway loop");
        }
      } else if (this.command(node.tokens, node.raw) === "exit") {
        return "exit";
      }
    }
    return undefined;
  }

  command([cmd, ...rest]: string[], raw: string): "exit" | undefined {
    const x = (index: number) => this.expand(rest[index]!);
    switch (cmd) {
      case "${ExitDo}":
        return "exit";
      case "ReadRegStr": {
        const value = rest[1] === "HKCR"
          ? this.reg.classesKey(x(2))?.values.get(x(3).toLowerCase())?.data
          : this.reg.hive(rest[1]!).read(x(2), x(3));
        if (value === undefined) this.error = true;
        this.setVar(rest[0]!, value ?? "");
        break;
      }
      case "WriteRegStr":
        this.reg.hive(rest[0]!).write(x(1), x(2), x(3));
        break;
      case "DeleteRegValue":
        this.reg.hive(rest[0]!).deleteValue(x(1), x(2));
        break;
      case "DeleteRegKey": {
        const ifEmpty = rest[0] === "/ifempty";
        const args = ifEmpty ? rest.slice(1) : rest;
        const path = this.expand(args[1]!);
        if (/\\$/.test(path) || path.toLowerCase() === "software\\classes") throw new Error(`Refusing to delete ${path}`);
        this.reg.hive(args[0]!).deleteKey(path, ifEmpty);
        break;
      }
      case "EnumRegKey":
      case "EnumRegValue": {
        const hkcr = rest[1] === "HKCR";
        const hive = hkcr ? undefined : this.reg.hive(rest[1]!);
        const path = x(2);
        const key = hive ? hive.key(path) : this.reg.classesKey(path);
        if (!key) { this.error = true; this.setVar(rest[0]!, ""); break; }
        const names = cmd === "EnumRegValue"
          ? [...key.values.values()].map((v) => v.name)
          : hive ? hive.subkeys(path) : this.reg.classesSubkeys(path);
        this.setVar(rest[0]!, names[Number(x(3))] ?? "");
        break;
      }
      case "StrCpy": {
        let value = x(1);
        const offset = rest[3] === undefined ? 0 : Number(x(3));
        value = value.slice(offset < 0 ? Math.max(0, value.length + offset) : offset);
        if (rest[2] !== undefined && x(2) !== "") {
          const length = Number(x(2));
          value = length < 0 ? value.slice(0, Math.max(0, value.length + length)) : value.slice(0, length);
        }
        this.setVar(rest[0]!, value);
        break;
      }
      case "IntOp": {
        if (rest[2] !== "+") throw new Error(`Unsupported IntOp ${raw}`);
        this.setVar(rest[0]!, String(Number(x(1)) + Number(x(3))));
        break;
      }
      case "Push":
        this.stack.push(x(0));
        break;
      case "Pop":
        this.setVar(rest[0]!, this.stack.pop() ?? "");
        break;
      case "ClearErrors":
        this.error = false;
        break;
      case "!insertmacro":
        this.run(rest[0]!, rest.slice(1));
        break;
      default:
        throw new Error(`Unsupported NSIS command: ${raw}`);
    }
    return undefined;
  }
}

export const EXT = "Software\\Classes\\.chemdraft";

export function uninstKey(build: Build) {
  return `Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${build.productName}`;
}

export const classKey = (progId: string) => `Software\\Classes\\${progId}`;

function expectEmptyStack(nsis: Nsis) {
  if (nsis.stack.length > 0) throw new Error(`NSIS stack left with ${JSON.stringify(nsis.stack)}`);
}

// The template's install section, reduced to what touches the association. With `interrupted`, the
// installer stops after APP_ASSOCIATE (and WriteUninstaller), before NSIS_HOOK_POSTINSTALL.
export function install(reg: Registry, build: Build, { interrupted = false } = {}) {
  const nsis = new Nsis(reg, build);
  nsis.run("NSIS_HOOK_PREINSTALL");
  // APP_ASSOCIATE
  reg.write(EXT, `${build.progId}_backup`, reg.read(EXT, "") ?? "");
  reg.write(EXT, "", build.progId);
  reg.write(classKey(build.progId), "", "ChemDraft CDXML document");
  reg.write(`${classKey(build.progId)}\\DefaultIcon`, "", `${build.instDir}\\chemdraft.exe,0`);
  reg.write(`${classKey(build.progId)}\\shell`, "", "open");
  reg.write(`${classKey(build.progId)}\\shell\\open`, "", `Open with ${build.productName}`);
  reg.write(`${classKey(build.progId)}\\shell\\open\\command`, "", `${build.instDir}\\chemdraft.exe "%1"`);
  if (interrupted) return;
  reg.write(nsis.uninstKey, "DisplayName", build.productName);
  nsis.run("NSIS_HOOK_POSTINSTALL");
  expectEmptyStack(nsis);
}

// The template's uninstall section, reduced the same way.
export function uninstall(reg: Registry, build: Build) {
  const nsis = new Nsis(reg, build);
  nsis.run("NSIS_HOOK_PREUNINSTALL");
  // APP_UNASSOCIATE
  reg.write(EXT, "", reg.read(EXT, `${build.progId}_backup`) ?? "");
  reg.deleteKey(classKey(build.progId));
  reg.deleteKey(nsis.uninstKey);
  nsis.run("NSIS_HOOK_POSTUNINSTALL");
  if (nsis.notified !== 1) throw new Error(`UPDATEFILEASSOC ran ${nsis.notified} times`);
  expectEmptyStack(nsis);
}
