import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type Build,
  type Hive,
  hook,
  install,
  macroBody,
  Registry,
  uninstall,
  uninstKey,
} from "./windows-installer-hooks-model";

// App Paths registration by the shared Windows installer hook (apps/desktop/src-tauri/windows/
// installer-hooks.nsh), run through the hook model so it is checked on macOS and Linux too. The
// association logic of the same hook is covered by apps/desktop/src/windowsAssociationQuoting.test.ts.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const desktopTauri = read("../../scripts/desktop-tauri.mjs");
const windowsConfig = JSON.parse(read("../../apps/desktop/src-tauri/tauri.windows.conf.json")) as {
  bundle: { fileAssociations: Array<{ name: string; ext: string[] }> };
};
const stableName = windowsConfig.bundle.fileAssociations.find((association) => association.ext.includes("chemdraft"))!.name;
const stable: Build = { productName: "ChemDraft", progId: stableName, instDir: "C:\\Program Files\\ChemDraft" };
const dev: Build = { productName: "ChemDraft (dev)", progId: `${stableName} (dev)`, instDir: "C:\\Program Files\\ChemDraft (dev)" };

const preInstall = macroBody("NSIS_HOOK_PREINSTALL");
const postInstall = macroBody("NSIS_HOOK_POSTINSTALL");
const pre = macroBody("NSIS_HOOK_PREUNINSTALL");
const post = macroBody("NSIS_HOOK_POSTUNINSTALL");

// Both builds install the Cargo binary, chemdraft.exe (Tauri CLI 2.11.2 no longer renames it after
// the product name), so they share this App Paths key in each scope.
const APP_PATHS = "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chemdraft.exe";
const exePath = (build: Build) => `${build.instDir}\\chemdraft.exe`;
const appPathsEntry = (hive: Hive) => {
  const key = hive.key(APP_PATHS);
  return key && Object.fromEntries([...key.values.values()].map((value) => [value.name, value.data]));
};

// Nothing of this build's App Paths registration is left behind.
function expectGone(reg: Registry, build: Build) {
  expect(reg.read(APP_PATHS, "")).not.toBe(exePath(build));
  expect(reg.key(uninstKey(build))).toBeUndefined();
}

describe("Windows App Paths registration", () => {
  const preUninstallAppPaths = 'ReadRegStr $ChemDraftAppPathsRecorded SHCTX "${UNINSTKEY}" "ChemDraftAppPath"';
  const appPathsOf = (build: Build) => ({ "": exePath(build), Path: build.instDir });

  // One machine with a per-user and an all-users installer: each sees the same two hives.
  function machine() {
    const user = new Registry("currentUser");
    const all = new Registry("perMachine");
    all.hkcu = user.hkcu;
    all.hklm = user.hklm;
    return { user, all };
  }

  it("keys off the executable both builds install, in the install's own scope", () => {
    // The model's MAINBINARYNAME: the Cargo package name, with no mainBinaryName anywhere to rename it,
    // and the branch build overrides only the identifier, product name and associations.
    const cargo = read("../../apps/desktop/src-tauri/Cargo.toml");
    expect(cargo).toMatch(/^\[package\]\nname = "chemdraft"$/m);
    expect(cargo).not.toMatch(/^\[\[bin\]\]/m);
    for (const file of ["tauri.conf.json", "tauri.windows.conf.json", "tauri.allusers.conf.json"]) {
      expect(read(`../../apps/desktop/src-tauri/${file}`)).not.toContain("mainBinaryName");
    }
    expect(desktopTauri).not.toContain("mainBinaryName");
    expect(desktopTauri).toMatch(/const devConfig = JSON\.stringify\(\{\n\s+identifier: identity\.devBundleId,\n\s+productName: DEV_PRODUCT_NAME,\n\s+bundle: \{ fileAssociations: devAssociations \}\n\s+\}\);/);

    const init = macroBody("ChemDraftAppPathsInit");
    expect(init).toContain('StrCpy $ChemDraftAppPathsKey "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${MAINBINARYNAME}.exe"');
    expect(init).toContain('StrCpy $ChemDraftAppPathsExe "$INSTDIR\\${MAINBINARYNAME}.exe"');
    const register = macroBody("ChemDraftRegisterAppPaths");
    expect(register).toContain('WriteRegStr SHCTX "$ChemDraftAppPathsKey" "" "$ChemDraftAppPathsExe"');
    expect(register).toContain('WriteRegStr SHCTX "$ChemDraftAppPathsKey" "Path" "$INSTDIR"');
    expect(register).toContain('WriteRegStr SHCTX "${UNINSTKEY}" "ChemDraftAppPath" "$ChemDraftAppPathsExe"');
    expect(register).toContain('DeleteRegValue SHCTX "${UNINSTKEY}" "ChemDraftAppPath"');
    expect(postInstall).toMatch(/!insertmacro ChemDraftRegisterAppPaths\s*$/);
    expect(preInstall).not.toContain("AppPaths");
    // The record is read before Tauri deletes the uninstall key, and the key is deleted only after the
    // install scope is restored, when this install wrote it and it still names this install's executable.
    expect(pre).toContain(preUninstallAppPaths);
    const removal = post.slice(post.indexOf("!insertmacro ChemDraftAppPathsInit"));
    expect(post.indexOf("!insertmacro SetContext")).toBeLessThan(post.indexOf("!insertmacro ChemDraftAppPathsInit"));
    expect(removal).toMatch(/\$\{If\} \$ChemDraftAppPathsRecorded != ""\n\s+\$\{AndIf\} \$ChemDraftAppPathsRecorded == \$ChemDraftAppPathsExe\n\s+ReadRegStr \$ChemDraftAppPathsCurrent SHCTX "\$ChemDraftAppPathsKey" ""\n\s+\$\{If\} \$ChemDraftAppPathsCurrent == \$ChemDraftAppPathsExe\n\s+DeleteRegKey SHCTX "\$ChemDraftAppPathsKey"/);
    // The key is named in one place only, after this build's executable.
    expect(hook.match(/^[^;\n]*App Paths.*$/gm)).toEqual([init.split("\n").find((line) => line.includes("App Paths"))]);
  });

  for (const mode of ["currentUser", "perMachine", "both:AllUsers", "both:CurrentUser"] as const) {
    it(`${mode}: registers the executable and install folder in SHCTX, then removes them`, () => {
      const reg = new Registry(mode);
      const other = reg.allUsers ? reg.hkcu : reg.hklm;
      install(reg, stable);
      expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(stable));
      expect(reg.read(uninstKey(stable), "ChemDraftAppPath")).toBe(exePath(stable));
      expect(appPathsEntry(other)).toBeUndefined();
      uninstall(reg, stable);
      expect(reg.key(APP_PATHS)).toBeUndefined();
      expect(appPathsEntry(other)).toBeUndefined();
      expectGone(reg, stable);
    });
  }

  it("leaves exactly one correct entry after a reinstall, an update, and an upgrade that uninstalls first", () => {
    const reg = new Registry();
    install(reg, stable);
    install(reg, stable);
    expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(stable));
    uninstall(reg, stable);
    install(reg, stable);
    expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(stable));
    expect(reg.hkcu.subkeys("Software\\Microsoft\\Windows\\CurrentVersion\\App Paths")).toEqual(["chemdraft.exe"]);
    uninstall(reg, stable);
    expect(reg.key(APP_PATHS)).toBeUndefined();
  });

  it("moves its own entry when the same build is reinstalled into another folder", () => {
    const reg = new Registry();
    install(reg, stable);
    const moved: Build = { ...stable, instDir: "D:\\Apps\\ChemDraft" };
    install(reg, moved);
    expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(moved));
    uninstall(reg, moved);
    expect(reg.key(APP_PATHS)).toBeUndefined();
  });

  for (const mode of ["currentUser", "perMachine"] as const)
  for (const [first, second] of [[stable, dev], [dev, stable]] as const)
  for (const removed of [first, second]) {
    const survivor = removed === first ? second : first;
    it(`${mode}: with ${first.productName} then ${second.productName} installed, uninstalling ${removed.productName} leaves ${survivor.productName}'s entry untouched`, () => {
      const reg = new Registry(mode);
      install(reg, first);
      install(reg, second);
      // The second build never takes the shared key from the first.
      expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(first));
      expect(reg.read(uninstKey(second), "ChemDraftAppPath")).toBeUndefined();
      // Reinstalling or updating the second build still leaves it alone.
      install(reg, second);
      expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(first));
      const before = appPathsEntry(reg.shctx);
      uninstall(reg, removed);
      if (removed === second) {
        expect(appPathsEntry(reg.shctx)).toEqual(before);
      } else {
        // The first build's own entry goes with it; the second build never had one to keep.
        expect(reg.key(APP_PATHS)).toBeUndefined();
        expect(reg.read(uninstKey(survivor), "ChemDraftAppPath")).toBeUndefined();
      }
      expectGone(reg, removed);
      // The survivor's next install or update claims the free key, and its uninstall removes it.
      install(reg, survivor);
      expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(survivor));
      uninstall(reg, survivor);
      expect(reg.key(APP_PATHS)).toBeUndefined();
    });
  }

  for (const [perUser, allUsers] of [[stable, stable], [stable, dev], [dev, stable]] as const)
  for (const removeAllUsers of [false, true]) {
    it(`a per-user ${perUser.productName} and an all-users ${allUsers.productName} keep separate entries; uninstalling the ${removeAllUsers ? "all-users" : "per-user"} one leaves the other`, () => {
      const { user, all } = machine();
      const perUserBuild: Build = { ...perUser, instDir: `C:\\Users\\A User\\AppData\\Local\\${perUser.productName}` };
      install(user, perUserBuild);
      install(all, allUsers);
      expect(appPathsEntry(user.hkcu)).toEqual(appPathsOf(perUserBuild));
      expect(appPathsEntry(user.hklm)).toEqual(appPathsOf(allUsers));
      if (removeAllUsers) {
        uninstall(all, allUsers);
        expect(appPathsEntry(user.hklm)).toBeUndefined();
        expect(appPathsEntry(user.hkcu)).toEqual(appPathsOf(perUserBuild));
      } else {
        uninstall(user, perUserBuild);
        expect(appPathsEntry(user.hkcu)).toBeUndefined();
        expect(appPathsEntry(user.hklm)).toEqual(appPathsOf(allUsers));
      }
    });
  }

  it("never overwrites or deletes another program's chemdraft.exe entry", () => {
    const reg = new Registry();
    reg.write(APP_PATHS, "", "C:\\Other\\chemdraft.exe");
    reg.write(APP_PATHS, "Path", "C:\\Other");
    install(reg, stable);
    install(reg, stable);
    expect(appPathsEntry(reg.shctx)).toEqual({ "": "C:\\Other\\chemdraft.exe", Path: "C:\\Other" });
    expect(reg.read(uninstKey(stable), "ChemDraftAppPath")).toBeUndefined();
    uninstall(reg, stable);
    expect(appPathsEntry(reg.shctx)).toEqual({ "": "C:\\Other\\chemdraft.exe", Path: "C:\\Other" });
  });

  it("keeps an entry repointed after install, and stops claiming it at the next install", () => {
    const reg = new Registry();
    install(reg, stable);
    reg.write(APP_PATHS, "", "C:\\Other\\chemdraft.exe");
    uninstall(reg, stable);
    expect(reg.read(APP_PATHS, "")).toBe("C:\\Other\\chemdraft.exe");

    install(reg, stable);
    expect(reg.read(APP_PATHS, "")).toBe("C:\\Other\\chemdraft.exe");
    expect(reg.read(uninstKey(stable), "ChemDraftAppPath")).toBeUndefined();
  });

  it("compares the executable path case-insensitively, as Windows does", () => {
    const reg = new Registry();
    install(reg, stable);
    reg.write(APP_PATHS, "", exePath(stable).toUpperCase());
    install(reg, stable);
    expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(stable));
    reg.write(APP_PATHS, "", exePath(stable).toLowerCase());
    uninstall(reg, stable);
    expect(reg.key(APP_PATHS)).toBeUndefined();
  });

  it("leaves the key alone when an install was interrupted before its post-install hook", () => {
    const reg = new Registry();
    install(reg, dev);
    install(reg, stable, { interrupted: true });
    uninstall(reg, stable);
    expect(appPathsEntry(reg.shctx)).toEqual(appPathsOf(dev));
  });
});
