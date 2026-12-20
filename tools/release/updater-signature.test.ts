import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import * as shared from "./updater-signature.mjs";
import * as windows from "./windows-updater.mjs";
import {
  isMainModule,
  loadLinuxUpdaterPublicKey,
  loadUpdaterPublicKey,
  main,
  signedVersionOf,
  verifyUpdaterFiles,
  verifyUpdaterSignature,
  verifyUpdaterSignatureVersion
} from "./updater-signature.mjs";

// Ephemeral test keys only. No project private key is read, stored, or needed.
function minisignKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = randomBytes(8);
  const key = Buffer.concat([Buffer.from("Ed"), id, publicKey.export({ format: "der", type: "spki" }).subarray(-32)]);
  const pubkey = Buffer.from(`untrusted comment: test key\n${key.toString("base64")}\n`).toString("base64");
  const signFile = (bytes: Buffer, comment = "timestamp:1792540800\tfile:test\tversion:1.2.6") => {
    const signature = sign(null, createHash("blake2b512").update(bytes).digest(), privateKey);
    const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey).toString("base64");
    const packet = Buffer.concat([Buffer.from("ED"), id, signature]).toString("base64");
    return Buffer.from(`untrusted comment: test signature\n${packet}\ntrusted comment: ${comment}\n${global}\n`).toString("base64");
  };
  return { pubkey, signFile };
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), "chemdraft-updater-signature-"));
  roots.push(root);
  return root;
}

describe("shared updater signature verifier", () => {
  it("is the very function the Windows module exports, so Windows behaviour cannot drift", () => {
    expect(windows.verifyUpdaterSignature).toBe(shared.verifyUpdaterSignature);
    expect(windows.verifyUpdaterSignatureVersion).toBe(shared.verifyUpdaterSignatureVersion);
    expect(windows.signedVersionOf).toBe(shared.signedVersionOf);
    expect(windows.loadUpdaterPublicKey).toBe(shared.loadUpdaterPublicKey);
    expect(windows.RELEASE_DOWNLOAD_BASE).toBe("https://github.com/jgassens/ChemDraft/releases/download");
    expect(windows.WINDOWS_PLATFORM_KEY).toBe("windows-x86_64-nsis");
  });

  it("loads the checked-in key and keeps the Windows error message", () => {
    expect(loadUpdaterPublicKey()).toMatch(/^[A-Za-z0-9+/=]+$/);
    const root = tempRoot();
    const config = join(root, "empty.json");
    writeFileSync(config, "{}");
    expect(() => loadUpdaterPublicKey(config)).toThrow("tauri.windows.conf.json: plugins.updater.pubkey: expected a nonempty updater public key");
  });

  it("gives Linux the Windows key and refuses a different Linux key", () => {
    const root = tempRoot();
    const windowsConfig = join(root, "tauri.windows.conf.json");
    const linuxConfig = join(root, "tauri.linux.conf.json");
    writeFileSync(windowsConfig, JSON.stringify({ plugins: { updater: { pubkey: "a2V5" } } }));
    // No Linux config yet, or one without its own key: the Windows key.
    expect(loadLinuxUpdaterPublicKey({ windowsConfig, linuxConfig })).toBe("a2V5");
    writeFileSync(linuxConfig, JSON.stringify({ bundle: {} }));
    expect(loadLinuxUpdaterPublicKey({ windowsConfig, linuxConfig })).toBe("a2V5");
    writeFileSync(linuxConfig, JSON.stringify({ plugins: { updater: { pubkey: "a2V5" } } }));
    expect(loadLinuxUpdaterPublicKey({ windowsConfig, linuxConfig })).toBe("a2V5");
    writeFileSync(linuxConfig, JSON.stringify({ plugins: { updater: { pubkey: "b3RoZXI=" } } }));
    expect(() => loadLinuxUpdaterPublicKey({ windowsConfig, linuxConfig })).toThrow(/same key as tauri\.windows\.conf\.json/);
    // The real checked-in configs agree.
    expect(loadLinuxUpdaterPublicKey()).toBe(loadUpdaterPublicKey());
  });

  it("verifies each file's .sig over its exact bytes and names the file that fails", () => {
    const { pubkey, signFile } = minisignKey();
    const root = tempRoot();
    const deb = join(root, "ChemDraft_1.2.6_amd64.deb");
    const appImage = join(root, "ChemDraft_1.2.6_amd64.AppImage");
    writeFileSync(deb, "deb bytes");
    writeFileSync(`${deb}.sig`, signFile(Buffer.from("deb bytes")));
    writeFileSync(appImage, "appimage bytes before repack");
    writeFileSync(`${appImage}.sig`, signFile(Buffer.from("appimage bytes before repack")));
    expect(verifyUpdaterFiles([deb, appImage], pubkey, "1.2.6")).toEqual([deb, appImage]);
    // Signed for 1.2.6: any other version is refused, and so is no version at all.
    expect(() => verifyUpdaterFiles([deb, appImage], pubkey, "1.2.7")).toThrow(/: Updater signature is for version 1\.2\.6, not 1\.2\.7\./);
    expect(() => verifyUpdaterFiles([deb], pubkey, "")).toThrow(/No version/);
    expect(() => verifyUpdaterFiles([deb], pubkey, undefined as unknown as string)).toThrow(/No version/);
    // A repack after signing changes the bytes: the stale signature is refused.
    writeFileSync(appImage, "appimage bytes after repack");
    expect(() => verifyUpdaterFiles([deb, appImage], pubkey, "1.2.6")).toThrow(new RegExp(`${appImage.replace(/[.\\]/g, "\\$&")}: Updater signature verification failed`));
    rmSync(`${deb}.sig`);
    expect(() => verifyUpdaterFiles([deb], pubkey, "1.2.6")).toThrow(/no updater signature/);
    expect(() => verifyUpdaterFiles([], pubkey, "1.2.6")).toThrow(/No files/);
    expect(() => verifyUpdaterFiles([appImage], minisignKey().pubkey, "1.2.6")).toThrow(/key ID mismatch/);
  });

  it("checks files against the checked-in key from the command line", () => {
    const root = tempRoot();
    const file = join(root, "ChemDraft_1.2.6_amd64.deb");
    writeFileSync(file, "bytes");
    writeFileSync(`${file}.sig`, minisignKey().signFile(Buffer.from("bytes")));
    // An ephemeral key never matches the project key.
    expect(() => main(["--platform", "linux", "--version", "1.2.6", file], { log: () => {} })).toThrow(/key ID mismatch/);
    expect(() => main(["--platform", "mac", "--version", "1.2.6", file])).toThrow(/Unknown platform/);
    expect(() => main(["--platform", "linux", "--version", "1.2.6"])).toThrow(/Usage/);
    // The version is required, and is a plain x.y.z.
    expect(() => main(["--platform", "linux", file])).toThrow(/Usage: .*--version <x\.y\.z>/);
    expect(() => main(["--platform", "linux", "--version", "v1.2.6", file])).toThrow(/not a version/);
  });

  it("verifies from the command line when run through a symlinked path, never exiting 0 unchecked", () => {
    const root = tempRoot();
    const linked = join(root, "linked-release");
    symlinkSync(fileURLToPath(new URL(".", import.meta.url)), linked, "dir");
    const file = join(root, "ChemDraft_1.2.6_amd64.deb");
    writeFileSync(file, "bytes");
    writeFileSync(`${file}.sig`, minisignKey().signFile(Buffer.from("bytes")));
    const result = spawnSync(process.execPath, [join(linked, "updater-signature.mjs"), "--platform", "linux", "--version", "1.2.6", file], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/updater-signature: .*key ID mismatch/);
  });

  it("fails closed when it cannot tell whether it was run as the script", () => {
    const self = fileURLToPath(new URL("./updater-signature.mjs", import.meta.url));
    const cannotRead = (path: string): string => {
      throw new Error(`ENOENT: no such file or directory, realpath '${path}'`);
    };
    // The plain path matches with no file system access, as in the sibling tools.
    expect(isMainModule(self, self, cannotRead)).toBe(true);
    expect(isMainModule(undefined, self)).toBe(false);
    expect(isMainModule("", self)).toBe(false);
    // Another script that exists is not this one.
    expect(isMainModule(fileURLToPath(import.meta.url), self)).toBe(false);
    // A symlinked path is matched by real path.
    const root = tempRoot();
    const linked = join(root, "linked-release");
    symlinkSync(fileURLToPath(new URL(".", import.meta.url)), linked, "dir");
    expect(isMainModule(join(linked, "updater-signature.mjs"), self)).toBe(true);
    // A path whose real path cannot be read is an error, never "not the script".
    expect(() => isMainModule(join(root, "gone", "updater-signature.mjs"), self))
      .toThrow(/can't tell whether .*updater-signature\.mjs is updater-signature\.mjs, so nothing was verified: ENOENT/);
    expect(() => isMainModule(join(linked, "updater-signature.mjs"), self, cannotRead)).toThrow(/so nothing was verified/);
    // End to end: loaded with an unreadable script path, the module exits 1 and says why.
    const load = (scriptPath: string) => spawnSync(process.execPath, ["--input-type=module", "-e",
      `process.argv[1] = ${JSON.stringify(scriptPath)}; await import(${JSON.stringify(new URL("./updater-signature.mjs", import.meta.url).href)});`],
    { encoding: "utf8" });
    const failed = load(join(root, "gone", "updater-signature.mjs"));
    expect(failed.status).toBe(1);
    expect(failed.stderr).toMatch(/^updater-signature: can't tell whether .* so nothing was verified/m);
    // Imported by another script that exists, it runs nothing and exits 0.
    const imported = load(fileURLToPath(import.meta.url));
    expect(imported.status).toBe(0);
    expect(imported.stderr).toBe("");
    expect(imported.stdout).toBe("");
  });

  it("reads the signed version by the plugin's rule, and only from a verified comment", () => {
    expect(signedVersionOf("timestamp:1\tfile:a.deb\tversion:1.2.6")).toBe("1.2.6");
    expect(signedVersionOf("timestamp:1\tfile:a.deb")).toBeUndefined();
    expect(signedVersionOf("timestamp:1\tfile:app-version:2.deb")).toBeUndefined();
    expect(signedVersionOf("version:1.2.6\tversion:9.9.9")).toBe("1.2.6");
    const { pubkey, signFile } = minisignKey();
    const bytes = Buffer.from("package");
    expect(verifyUpdaterSignature(bytes, signFile(bytes), pubkey)).toBe("timestamp:1792540800\tfile:test\tversion:1.2.6");
    // Same, older, newer, missing.
    expect(verifyUpdaterSignatureVersion(bytes, signFile(bytes), pubkey, "1.2.6")).toBe("1.2.6");
    expect(() => verifyUpdaterSignatureVersion(bytes, signFile(bytes), pubkey, "1.2.5")).toThrow("Updater signature is for version 1.2.6, not 1.2.5.");
    expect(() => verifyUpdaterSignatureVersion(bytes, signFile(bytes, "timestamp:1\tfile:x\tversion:1.2.5"), pubkey, "1.2.6"))
      .toThrow("Updater signature is for version 1.2.5, not 1.2.6.");
    expect(() => verifyUpdaterSignatureVersion(bytes, signFile(bytes, "timestamp:1\tfile:x"), pubkey, "1.2.6"))
      .toThrow('Updater signature has no signed version; sign it with "tauri signer sign --app-version 1.2.6".');
    // The version is covered by the signature: editing it in the .sig fails verification.
    const raw = Buffer.from(signFile(bytes), "base64").toString("utf8").replace("version:1.2.6", "version:1.2.7");
    expect(() => verifyUpdaterSignatureVersion(bytes, Buffer.from(raw).toString("base64"), pubkey, "1.2.7")).toThrow(/verification failed/);
  });

  it("verifies the committed real-CLI fixture: one signature bound to 1.2.3, one with no version", () => {
    // Made by Tauri CLI 2.11.5 with a throwaway key; the Rust tests check the same files with the
    // plugin's rule (apps/desktop/src-tauri/tests/fixtures/updater-signature/README.md).
    const fixture = (name: string) => readFileSync(new URL(`../../apps/desktop/src-tauri/tests/fixtures/updater-signature/${name}`, import.meta.url));
    const bytes = fixture("package.bin");
    const pubkey = fixture("throwaway-key.pub").toString("utf8");
    expect(pubkey).not.toBe(loadUpdaterPublicKey());
    const versioned = fixture("package.bin.versioned.sig").toString("utf8");
    const unversioned = fixture("package.bin.unversioned.sig").toString("utf8");
    expect(verifyUpdaterSignatureVersion(bytes, versioned, pubkey, "1.2.3")).toBe("1.2.3");
    expect(() => verifyUpdaterSignatureVersion(bytes, versioned, pubkey, "1.2.4")).toThrow(/for version 1\.2\.3, not 1\.2\.4/);
    expect(() => verifyUpdaterSignatureVersion(bytes, versioned, pubkey, "1.2.2")).toThrow(/for version 1\.2\.3, not 1\.2\.2/);
    expect(signedVersionOf(verifyUpdaterSignature(bytes, unversioned, pubkey))).toBeUndefined();
    expect(() => verifyUpdaterSignatureVersion(bytes, unversioned, pubkey, "1.2.3")).toThrow(/no signed version/);
  });

  function tauriCli(context: { skip: (note?: string) => void }): string | undefined {
    const desktopRequire = createRequire(new URL("../../apps/desktop/package.json", import.meta.url));
    try {
      return desktopRequire.resolve("@tauri-apps/cli/tauri.js");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") throw error;
      context.skip("Tauri CLI is not installed/resolvable from the desktop package.");
      return undefined;
    }
  }

  it("accepts an actual Tauri CLI signature made with an empty-password ephemeral key and --app-version, as in production", (context) => {
    const cli = tauriCli(context);
    if (!cli) return;
    const root = tempRoot();
    const key = join(root, "test.key");
    const deb = join(root, "ChemDraft_1.2.6_amd64.deb");
    // The production key has an empty password; --ci with no --password writes one like it.
    const generated = spawnSync(process.execPath, [cli, "signer", "generate", "--ci", "--write-keys", key]);
    expect(generated.status).toBe(0);
    writeFileSync(deb, "deb bytes");
    // As linux-build.yml signs: the password secret is unset, so the environment carries an empty string.
    const signed = spawnSync(process.execPath, [cli, "signer", "sign", "--app-version", "1.2.6", deb], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" }
    });
    expect(signed.status).toBe(0);
    const pubkey = readFileSync(`${key}.pub`, "utf8");
    expect(verifyUpdaterSignatureVersion(readFileSync(deb), readFileSync(`${deb}.sig`, "utf8"), pubkey, "1.2.6")).toBe("1.2.6");
    expect(verifyUpdaterFiles([deb], pubkey, "1.2.6")).toEqual([deb]);
    expect(() => verifyUpdaterFiles([deb], pubkey, "1.2.5")).toThrow(/for version 1\.2\.6, not 1\.2\.5/);
    // The same CLI without --app-version writes no version: refused.
    rmSync(`${deb}.sig`);
    const unversioned = spawnSync(process.execPath, [cli, "signer", "sign", deb], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" }
    });
    expect(unversioned.status).toBe(0);
    expect(() => verifyUpdaterSignature(readFileSync(deb), readFileSync(`${deb}.sig`, "utf8"), pubkey)).not.toThrow();
    expect(() => verifyUpdaterFiles([deb], pubkey, "1.2.6")).toThrow(/no signed version/);
  });

  it("accepts an actual Tauri CLI signature made with a password-protected ephemeral key", (context) => {
    const cli = tauriCli(context);
    if (!cli) return;
    const root = tempRoot();
    const key = join(root, "test.key");
    const appImage = join(root, "ChemDraft_1.2.6_amd64.AppImage");
    // Capture all CLI output: even generated test keys must not appear in test logs.
    const generated = spawnSync(process.execPath, [cli, "signer", "generate", "--ci", "--password", "test-only", "--write-keys", key]);
    expect(generated.status).toBe(0);
    writeFileSync(appImage, "repacked AppImage bytes");
    // As linux-build.yml signs when the password secret is set: key and password from the environment.
    const signed = spawnSync(process.execPath, [cli, "signer", "sign", "--app-version", "1.2.6", appImage], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: `\n${readFileSync(key, "utf8").trim()}\n`.trim(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "test-only" }
    });
    expect(signed.status).toBe(0);
    expect(verifyUpdaterSignatureVersion(readFileSync(appImage), readFileSync(`${appImage}.sig`, "utf8"),
      readFileSync(`${key}.pub`, "utf8"), "1.2.6")).toBe("1.2.6");
  });
});
