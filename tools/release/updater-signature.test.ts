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
  loadLinuxUpdaterPublicKey,
  loadUpdaterPublicKey,
  main,
  verifyUpdaterFiles,
  verifyUpdaterSignature
} from "./updater-signature.mjs";

// Ephemeral test keys only. No project private key is read, stored, or needed.
function minisignKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = randomBytes(8);
  const key = Buffer.concat([Buffer.from("Ed"), id, publicKey.export({ format: "der", type: "spki" }).subarray(-32)]);
  const pubkey = Buffer.from(`untrusted comment: test key\n${key.toString("base64")}\n`).toString("base64");
  const signFile = (bytes: Buffer, comment = "timestamp:1792540800\tfile:test") => {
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
    expect(verifyUpdaterFiles([deb, appImage], pubkey)).toEqual([deb, appImage]);
    // A repack after signing changes the bytes: the stale signature is refused.
    writeFileSync(appImage, "appimage bytes after repack");
    expect(() => verifyUpdaterFiles([deb, appImage], pubkey)).toThrow(new RegExp(`${appImage.replace(/[.\\]/g, "\\$&")}: Updater signature verification failed`));
    rmSync(`${deb}.sig`);
    expect(() => verifyUpdaterFiles([deb], pubkey)).toThrow(/no updater signature/);
    expect(() => verifyUpdaterFiles([], pubkey)).toThrow(/No files/);
    expect(() => verifyUpdaterFiles([appImage], minisignKey().pubkey)).toThrow(/key ID mismatch/);
  });

  it("checks files against the checked-in key from the command line", () => {
    const root = tempRoot();
    const file = join(root, "ChemDraft_1.2.6_amd64.deb");
    writeFileSync(file, "bytes");
    writeFileSync(`${file}.sig`, minisignKey().signFile(Buffer.from("bytes")));
    // An ephemeral key never matches the project key.
    expect(() => main(["--platform", "linux", file], { log: () => {} })).toThrow(/key ID mismatch/);
    expect(() => main(["--platform", "mac", file])).toThrow(/Unknown platform/);
    expect(() => main(["--platform", "linux"])).toThrow(/Usage/);
  });

  it("verifies from the command line when run through a symlinked path, never exiting 0 unchecked", () => {
    const root = tempRoot();
    const linked = join(root, "linked-release");
    symlinkSync(fileURLToPath(new URL(".", import.meta.url)), linked, "dir");
    const file = join(root, "ChemDraft_1.2.6_amd64.deb");
    writeFileSync(file, "bytes");
    writeFileSync(`${file}.sig`, minisignKey().signFile(Buffer.from("bytes")));
    const result = spawnSync(process.execPath, [join(linked, "updater-signature.mjs"), "--platform", "linux", file], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/updater-signature: .*key ID mismatch/);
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

  it("accepts an actual Tauri CLI signature made with an empty-password ephemeral key, as in production", (context) => {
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
    const signed = spawnSync(process.execPath, [cli, "signer", "sign", deb], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" }
    });
    expect(signed.status).toBe(0);
    expect(() => verifyUpdaterSignature(readFileSync(deb), readFileSync(`${deb}.sig`, "utf8"),
      readFileSync(`${key}.pub`, "utf8"))).not.toThrow();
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
    const signed = spawnSync(process.execPath, [cli, "signer", "sign", appImage], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: `\n${readFileSync(key, "utf8").trim()}\n`.trim(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "test-only" }
    });
    expect(signed.status).toBe(0);
    expect(() => verifyUpdaterSignature(readFileSync(appImage), readFileSync(`${appImage}.sig`, "utf8"),
      readFileSync(`${key}.pub`, "utf8"))).not.toThrow();
  });
});
