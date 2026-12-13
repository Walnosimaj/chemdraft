import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// App Paths registration by the shared Windows installer hook (apps/desktop/src-tauri/windows/
// installer-hooks.nsh). Only a stable installer registers it; the decision is made when makensis
// compiles the hook, from CHEMDRAFT_REGISTER_APP_PATHS (set by scripts/desktop-tauri.mjs, tested in
// scripts/desktop-tauri.test.ts). The two App Paths macros are run here through a small interpreter,
// so this is checked on any host. The association logic of the same hook is covered by
// apps/desktop/src/windowsAssociationQuoting.test.ts.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const hook = read("../../apps/desktop/src-tauri/windows/installer-hooks.nsh");
const macroBody = (name: string) =>
  hook.match(new RegExp(`^!macro ${name}(?:[ \\t]+[^\\n]*)?\\n([\\s\\S]*?)^!macroend`, "m"))?.[1] ?? "";

// Both builds install the Cargo binary, chemdraft.exe, so they would share this key in each scope.
const APP_PATHS = "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chemdraft.exe";
const REGISTER = "ChemDraftRegisterAppPaths";
const UNREGISTER = "ChemDraftUnregisterAppPaths";

type Build = { stable: boolean; instDir: string };
const stable: Build = { stable: true, instDir: "C:\\Program Files\\ChemDraft" };
const dev: Build = { stable: false, instDir: "C:\\Program Files\\ChemDraft (dev)" };
const exePath = (build: Build) => `${build.instDir}\\chemdraft.exe`;

// A registry hive: key and value names are case-insensitive.
class Hive {
  keys = new Map<string, Map<string, { name: string; data: string }>>();
  entry(path: string) {
    const values = this.keys.get(path.toLowerCase());
    return values && Object.fromEntries([...values.values()].map((value) => [value.name, value.data]));
  }
  read(path: string, name: string) {
    return this.keys.get(path.toLowerCase())?.get(name.toLowerCase())?.data;
  }
  write(path: string, name: string, data: string) {
    const key = path.toLowerCase();
    if (!this.keys.has(key)) this.keys.set(key, new Map());
    this.keys.get(key)!.set(name.toLowerCase(), { name, data });
  }
  deleteKey(path: string) {
    this.keys.delete(path.toLowerCase());
  }
}

// One machine: SHCTX is HKCU for a per-user install and HKLM for an all-users one.
const machine = () => ({ HKCU: new Hive(), HKLM: new Hive() });
type Machine = ReturnType<typeof machine>;
type Scope = "perUser" | "allUsers";

function tokenize(line: string) {
  return [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]!);
}

// Inserts MACRO as makensis compiles it for BUILD, then runs it. Defines are substituted as text and
// !if/!endif resolved at compile time; the compiled lines are returned so tests can inspect them.
// With the variable unset, makensis leaves "$%CHEMDRAFT_REGISTER_APP_PATHS%" as written.
function compile(macro: string, build: Build) {
  const defines: Record<string, string> = {
    MAINBINARYNAME: "chemdraft",
    CHEMDRAFT_REGISTER_APP_PATHS: build.stable ? "1" : "$%CHEMDRAFT_REGISTER_APP_PATHS%",
  };
  const out: string[] = [];
  const open: boolean[] = [];
  for (const raw of macroBody(macro).split("\n")) {
    const line = raw.trim().replace(/\$\{(\w+)\}/g, (whole, name: string) => defines[name] ?? whole);
    if (line === "" || line.startsWith(";")) continue;
    const [cmd, ...rest] = tokenize(line);
    if (cmd === "!if") {
      if (rest.length !== 3 || rest[1] !== "==") throw new Error(`Unsupported directive ${line}`);
      open.push(rest[0] === rest[2]);
    } else if (cmd === "!endif") {
      if (open.pop() === undefined) throw new Error(`Unbalanced ${line}`);
    } else if (cmd!.startsWith("!")) {
      throw new Error(`Unsupported directive ${line}`);
    } else if (open.every(Boolean)) {
      out.push(line);
    }
  }
  if (open.length > 0) throw new Error(`Unclosed !if in ${macro}`);
  return out;
}

function run(macro: string, reg: Machine, scope: Scope, build: Build) {
  const shctx = scope === "allUsers" ? reg.HKLM : reg.HKCU;
  const vars = new Map([["INSTDIR", build.instDir], ["ChemDraftAssociationScratch", ""]]);
  const expand = (s: string) => {
    if (s.includes("${") && !/^\$\{(If|EndIf)\}$/.test(s)) throw new Error(`Unexpanded define in ${s}`);
    return s.replace(/\$(\w+)/g, (whole, name: string) => vars.get(name) ?? whole);
  };
  const hive = (root: string) => {
    if (root !== "SHCTX") throw new Error(`Unexpected registry root ${root}`);
    return shctx;
  };
  const skipping: boolean[] = [];
  for (const line of compile(macro, build)) {
    const [cmd, ...rest] = tokenize(line);
    if (cmd === "${If}") {
      if (rest.length !== 3 || rest[1] !== "==") throw new Error(`Unsupported condition ${line}`);
      const parentSkipping = skipping.some(Boolean);
      skipping.push(parentSkipping || expand(rest[0]!).toLowerCase() !== expand(rest[2]!).toLowerCase());
      continue;
    }
    if (cmd === "${EndIf}") { skipping.pop(); continue; }
    if (skipping.some(Boolean)) continue;
    const x = (index: number) => expand(rest[index]!);
    switch (cmd) {
      case "WriteRegStr": hive(rest[0]!).write(x(1), x(2), x(3)); break;
      case "ReadRegStr": vars.set(rest[0]!.slice(1), hive(rest[1]!).read(x(2), x(3)) ?? ""); break;
      case "DeleteRegKey": hive(rest[0]!).deleteKey(x(1)); break;
      default: throw new Error(`Unsupported NSIS command: ${line}`);
    }
  }
}

const install = (reg: Machine, scope: Scope, build: Build) => run(REGISTER, reg, scope, build);
const uninstall = (reg: Machine, scope: Scope, build: Build) => run(UNREGISTER, reg, scope, build);
const shctxOf = (reg: Machine, scope: Scope) => (scope === "allUsers" ? reg.HKLM : reg.HKCU);
const entryOf = (build: Build) => ({ "": exePath(build), Path: build.instDir });

describe("Windows App Paths registration", () => {
  it("keys off the executable both builds install", () => {
    // MAINBINARYNAME is the Cargo package name, with no mainBinaryName anywhere to rename it.
    const cargo = read("../../apps/desktop/src-tauri/Cargo.toml");
    expect(cargo).toMatch(/^\[package\]\nname = "chemdraft"$/m);
    expect(cargo).not.toMatch(/^\[\[bin\]\]/m);
    for (const file of ["tauri.conf.json", "tauri.windows.conf.json", "tauri.allusers.conf.json"]) {
      expect(read(`../../apps/desktop/src-tauri/${file}`)).not.toContain("mainBinaryName");
    }
    expect(read("../../scripts/desktop-tauri.mjs")).not.toContain("mainBinaryName");
  });

  it("is decided at compile time and runs in the install scope after the install and uninstall", () => {
    expect(hook).toMatch(/^!define CHEMDRAFT_REGISTER_APP_PATHS "\$%CHEMDRAFT_REGISTER_APP_PATHS%"$/m);
    // Each macro is nothing but its stable-only block.
    for (const macro of [REGISTER, UNREGISTER]) {
      const lines = macroBody(macro).trim().split("\n").map((line) => line.trim());
      expect(lines[0]).toBe('!if "${CHEMDRAFT_REGISTER_APP_PATHS}" == "1"');
      expect(lines.at(-1)).toBe("!endif");
      expect(lines.slice(1, -1).some((line) => line.startsWith("!"))).toBe(false);
    }
    // App Paths is named in these two macros only.
    const named = hook.split(/^!macroend$/m).filter((part) => /^[^;\n]*App Paths/m.test(part));
    expect(named.map((part) => part.match(/^!macro (\S+)/m)?.[1])).toEqual([REGISTER, UNREGISTER]);
    const post = macroBody("NSIS_HOOK_POSTINSTALL");
    const postUn = macroBody("NSIS_HOOK_POSTUNINSTALL");
    expect(post).toMatch(new RegExp(`!insertmacro ${REGISTER}\\s*$`));
    // After Tauri's app-data removal, the uninstall restores the install scope before SHCTX is used.
    expect(postUn.indexOf("!insertmacro SetContext")).toBeGreaterThanOrEqual(0);
    expect(postUn.indexOf("!insertmacro SetContext")).toBeLessThan(postUn.indexOf(`!insertmacro ${UNREGISTER}`));
    for (const macro of ["NSIS_HOOK_PREINSTALL", "NSIS_HOOK_PREUNINSTALL"]) {
      expect(macroBody(macro)).not.toContain("AppPaths");
    }
    expect(hook.match(new RegExp(`!insertmacro (${REGISTER}|${UNREGISTER})\\b`, "g"))).toEqual([
      `!insertmacro ${REGISTER}`,
      `!insertmacro ${UNREGISTER}`,
    ]);
  });

  it("compiles to no App Paths code at all in a dev installer and uninstaller", () => {
    expect(compile(REGISTER, dev)).toEqual([]);
    expect(compile(UNREGISTER, dev)).toEqual([]);
    expect(compile(REGISTER, stable).length).toBeGreaterThan(0);
    expect(compile(UNREGISTER, stable).length).toBeGreaterThan(0);
  });

  for (const scope of ["perUser", "allUsers"] as const) {
    describe(scope, () => {
      it("a stable install writes the executable and install folder to SHCTX only; its uninstall removes them", () => {
        const reg = machine();
        const other = scope === "allUsers" ? reg.HKCU : reg.HKLM;
        install(reg, scope, stable);
        expect(shctxOf(reg, scope).entry(APP_PATHS)).toEqual(entryOf(stable));
        expect(other.keys.size).toBe(0);
        install(reg, scope, stable);
        expect(shctxOf(reg, scope).entry(APP_PATHS)).toEqual(entryOf(stable));
        uninstall(reg, scope, stable);
        expect(shctxOf(reg, scope).keys.size).toBe(0);
        expect(other.keys.size).toBe(0);
      });

      it("a dev install and uninstall never touch the key", () => {
        const reg = machine();
        install(reg, scope, dev);
        uninstall(reg, scope, dev);
        expect(reg.HKCU.keys.size + reg.HKLM.keys.size).toBe(0);

        reg.HKCU.write(APP_PATHS, "", "C:\\Elsewhere\\chemdraft.exe");
        reg.HKLM.write(APP_PATHS, "", "C:\\Elsewhere\\chemdraft.exe");
        const before = JSON.stringify([...reg.HKCU.keys, ...reg.HKLM.keys].map(([k, v]) => [k, [...v]]));
        install(reg, scope, dev);
        uninstall(reg, scope, dev);
        expect(JSON.stringify([...reg.HKCU.keys, ...reg.HKLM.keys].map(([k, v]) => [k, [...v]]))).toBe(before);
      });

      it("a dev uninstall leaves stable's key alone, whichever was installed first", () => {
        for (const order of [[stable, dev], [dev, stable]]) {
          const reg = machine();
          for (const build of order) install(reg, scope, build);
          expect(shctxOf(reg, scope).entry(APP_PATHS)).toEqual(entryOf(stable));
          uninstall(reg, scope, dev);
          expect(shctxOf(reg, scope).entry(APP_PATHS)).toEqual(entryOf(stable));
          uninstall(reg, scope, stable);
          expect(shctxOf(reg, scope).entry(APP_PATHS)).toBeUndefined();
        }
      });

      it("a stable uninstall leaves a key that now points elsewhere alone", () => {
        const reg = machine();
        install(reg, scope, stable);
        shctxOf(reg, scope).write(APP_PATHS, "", "D:\\Moved\\chemdraft.exe");
        uninstall(reg, scope, stable);
        expect(shctxOf(reg, scope).entry(APP_PATHS)).toEqual({ "": "D:\\Moved\\chemdraft.exe", Path: stable.instDir });
      });

      it("a stable uninstall compares the executable path case-insensitively, as Windows does", () => {
        const reg = machine();
        install(reg, scope, stable);
        shctxOf(reg, scope).write(APP_PATHS, "", exePath(stable).toUpperCase());
        uninstall(reg, scope, stable);
        expect(shctxOf(reg, scope).entry(APP_PATHS)).toBeUndefined();
      });
    });
  }

  it("a per-user and an all-users stable install keep separate entries; uninstalling one leaves the other", () => {
    const perUser: Build = { ...stable, instDir: "C:\\Users\\A User\\AppData\\Local\\ChemDraft" };
    for (const removed of ["perUser", "allUsers"] as const) {
      const reg = machine();
      install(reg, "perUser", perUser);
      install(reg, "allUsers", stable);
      expect(reg.HKCU.entry(APP_PATHS)).toEqual(entryOf(perUser));
      expect(reg.HKLM.entry(APP_PATHS)).toEqual(entryOf(stable));
      uninstall(reg, removed, removed === "perUser" ? perUser : stable);
      expect(reg.HKCU.entry(APP_PATHS)).toEqual(removed === "perUser" ? undefined : entryOf(perUser));
      expect(reg.HKLM.entry(APP_PATHS)).toEqual(removed === "allUsers" ? undefined : entryOf(stable));
    }
  });
});
