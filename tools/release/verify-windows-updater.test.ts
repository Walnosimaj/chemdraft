import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";
import { installerVersion, main, verifyUpdaterSignature, verifyUpdaterSignatureVersion } from "./verify-windows-updater";

const VERSIONED = "timestamp:1792540800\tfile:ChemDraft_1.0.0_x64-setup.exe\tversion:1.0.0";
const UNVERSIONED = "timestamp:1792540800\tfile:ChemDraft_1.0.0_x64-setup.exe";

// Ephemeral test keys only. No project private key is read, stored, or needed.
function signed(algorithm = "ED", comment = VERSIONED, installer = Buffer.from("final Authenticode-signed installer bytes")) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = randomBytes(8);
  const message = algorithm === "ED" ? createHash("blake2b512").update(installer).digest() : installer;
  const signature = sign(null, message, privateKey);
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey).toString("base64");
  const packet = Buffer.concat([Buffer.from(algorithm), id, signature]).toString("base64");
  const key = Buffer.concat([Buffer.from("Ed"), id, publicKey.export({ format: "der", type: "spki" }).subarray(-32)]);
  const pubkey = Buffer.from(`untrusted comment: test key\n${key.toString("base64")}\n`).toString("base64");
  const encode = (text: string) => Buffer.from(text).toString("base64");
  const raw = `untrusted comment: test signature\n${packet}\ntrusted comment: ${comment}\n${global}\n`;
  return { installer, pubkey, sig: encode(raw), raw, encode };
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), "chemdraft-updater-verify-"));
  roots.push(root);
  return root;
}

function tauriCli(context: { skip: (note?: string) => void }): string | undefined {
  const desktopRequire = createRequire(new URL("../../apps/desktop/package.json", import.meta.url));
  try {
    return desktopRequire.resolve("@tauri-apps/cli/tauri.js");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") throw error;
    context.skip("Tauri CLI is not installed/resolvable from the desktop package; skipping real CLI signature test.");
    return undefined;
  }
}

describe("Windows updater verification", () => {
  it("accepts an actual Tauri CLI signature bound to its version, signed as windows-release.yml signs", (context) => {
    const cli = tauriCli(context);
    if (!cli) return;
    const root = tempRoot();
    const key = join(root, "test.key");
    const installer = join(root, "ChemDraft_1.2.3_x64-setup.exe");
    // Capture all CLI output: even generated test keys must not appear in test logs.
    const generated = spawnSync(process.execPath, [cli, "signer", "generate", "--ci", "--password", "", "--write-keys", key]);
    expect(generated.status).toBe(0);
    writeFileSync(installer, "final installer test bytes");
    // The workflow's argument order: the version option after the file.
    const signedRun = spawnSync(process.execPath, [cli, "signer", "sign", "--password", "", installer, "--app-version", "1.2.3"], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim() }
    });
    expect(signedRun.status).toBe(0);
    const pubkey = readFileSync(`${key}.pub`, "utf8");
    const sig = readFileSync(`${installer}.sig`, "utf8");
    expect(verifyUpdaterSignature(readFileSync(installer), sig, pubkey)).toMatch(/\tversion:1\.2\.3$/);
    expect(verifyUpdaterSignatureVersion(readFileSync(installer), sig, pubkey, "1.2.3")).toBe("1.2.3");
    expect(() => verifyUpdaterSignatureVersion(readFileSync(installer), sig, pubkey, "1.2.4")).toThrow(/for version 1\.2\.3, not 1\.2\.4/);
    const logs: string[] = [];
    main([installer], { publicKey: () => pubkey, log: (line) => logs.push(line) });
    main([installer, "--version", "1.2.3"], { publicKey: () => pubkey, log: (line) => logs.push(line) });
    expect(logs).toEqual(Array(2).fill("Updater signature for 1.2.3 verified against tauri.windows.conf.json."));
    expect(() => main([installer, "--version", "1.2.2"], { publicKey: () => pubkey })).toThrow(/for version 1\.2\.3, not 1\.2\.2/);
  });

  it("refuses an actual Tauri CLI signature made without --app-version", (context) => {
    const cli = tauriCli(context);
    if (!cli) return;
    const root = tempRoot();
    const key = join(root, "test.key");
    const installer = join(root, "ChemDraft_1.2.3_x64-allusers-setup.exe");
    expect(spawnSync(process.execPath, [cli, "signer", "generate", "--ci", "--password", "", "--write-keys", key]).status).toBe(0);
    writeFileSync(installer, "final installer test bytes");
    const signedRun = spawnSync(process.execPath, [cli, "signer", "sign", "--password", "", installer], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim() }
    });
    expect(signedRun.status).toBe(0);
    const pubkey = readFileSync(`${key}.pub`, "utf8");
    // The signature itself is good; only the version is missing.
    expect(() => verifyUpdaterSignature(readFileSync(installer), readFileSync(`${installer}.sig`, "utf8"), pubkey)).not.toThrow();
    expect(() => main([installer], { publicKey: () => pubkey })).toThrow(/no signed version/);
  });

  it.each(["ED", "Ed"])("verifies %s Minisign packets in Tauri's base64 envelope", (algorithm) => {
    const { installer, pubkey, sig } = signed(algorithm);
    expect(() => verifyUpdaterSignature(installer, sig, pubkey)).not.toThrow();
    expect(verifyUpdaterSignatureVersion(installer, sig, pubkey, "1.0.0")).toBe("1.0.0");
  });

  it("requires the signed version to be exactly the installer's version", () => {
    const { installer, pubkey, sig } = signed();
    expect(() => verifyUpdaterSignatureVersion(installer, sig, pubkey, "1.0.1")).toThrow(/for version 1\.0\.0, not 1\.0\.1/);
    expect(() => verifyUpdaterSignatureVersion(installer, sig, pubkey, "0.9.9")).toThrow(/for version 1\.0\.0, not 0\.9\.9/);
    expect(() => verifyUpdaterSignatureVersion(installer, sig, pubkey, "")).toThrow(/No version/);
    const missing = signed("ED", UNVERSIONED);
    expect(() => verifyUpdaterSignatureVersion(missing.installer, missing.sig, missing.pubkey, "1.0.0")).toThrow(/no signed version/);
    // A `version:` inside another field is not a signed version (the plugin's rule).
    const embedded = signed("ED", "timestamp:1\tfile:app-version:1.0.0.exe");
    expect(() => verifyUpdaterSignatureVersion(embedded.installer, embedded.sig, embedded.pubkey, "1.0.0")).toThrow(/no signed version/);
    // A leading "v" is not the feed's spelling.
    const prefixed = signed("ED", "timestamp:1\tfile:x\tversion:v1.0.0");
    expect(() => verifyUpdaterSignatureVersion(prefixed.installer, prefixed.sig, prefixed.pubkey, "1.0.0")).toThrow(/for version v1\.0\.0, not 1\.0\.0/);
  });

  it("checks the version on the command line, from --version or the installer name", () => {
    const root = tempRoot();
    const installer = join(root, "ChemDraft_1.0.0_x64-setup.exe");
    const { installer: bytes, pubkey, sig } = signed("ED", VERSIONED, Buffer.from("bytes"));
    writeFileSync(installer, bytes);
    writeFileSync(`${installer}.sig`, sig);
    expect(() => main([installer], { publicKey: () => pubkey, log: () => {} })).not.toThrow();
    expect(() => main([installer, "--version", "1.0.1"], { publicKey: () => pubkey })).toThrow(/not 1\.0\.1/);
    expect(() => main([installer, "--version", "v1.0.0"], { publicKey: () => pubkey })).toThrow(/not a version/);
    expect(() => main([installer, "--version"], { publicKey: () => pubkey })).toThrow(/Usage/);
    expect(() => main([], { publicKey: () => pubkey })).toThrow(/Usage/);
    const renamed = join(root, "setup.exe");
    writeFileSync(renamed, bytes);
    writeFileSync(`${renamed}.sig`, sig);
    expect(() => main([renamed], { publicKey: () => pubkey })).toThrow(/Cannot tell the version/);
    expect(() => main([renamed, "--version", "1.0.0"], { publicKey: () => pubkey, log: () => {} })).not.toThrow();
    // The checked-in key never matches an ephemeral one.
    expect(() => main([installer])).toThrow(/key ID mismatch/);
  });

  it("reads the version from every updater installer name and nothing else", () => {
    expect(installerVersion("ChemDraft_1.2.6_x64-setup.exe")).toBe("1.2.6");
    expect(installerVersion("ChemDraft_1.2.6_x64-allusers-setup.exe")).toBe("1.2.6");
    expect(installerVersion("ChemDraft (dev)_1.2.6_x64-setup.exe")).toBeUndefined();
    expect(installerVersion("ChemDraft_v1.2.6_x64-setup.exe")).toBeUndefined();
    expect(installerVersion("ChemDraft_1.2.6_amd64.deb")).toBeUndefined();
  });

  it("rejects signing before Authenticode changes the bytes", () => {
    const { installer, pubkey, sig } = signed();
    expect(() => verifyUpdaterSignature(Buffer.concat([installer, Buffer.from("certificate")]), sig, pubkey))
      .toThrow(/verification failed/);
    expect(() => verifyUpdaterSignatureVersion(Buffer.concat([installer, Buffer.from("certificate")]), sig, pubkey, "1.0.0"))
      .toThrow(/verification failed/);
  });

  it("rejects a different key, tampered comments, truncated packets and unsupported algorithms", () => {
    const { installer, pubkey, sig, raw, encode } = signed();
    expect(() => verifyUpdaterSignature(installer, sig, signed().pubkey)).toThrow(/key ID mismatch/);
    expect(() => verifyUpdaterSignature(installer, encode(raw.replace("timestamp:1792540800", "timestamp:1")), pubkey))
      .toThrow(/verification failed/);
    // The signed version is part of the authenticated comment: editing it breaks the signature.
    expect(() => verifyUpdaterSignatureVersion(installer, encode(raw.replace("version:1.0.0", "version:1.0.1")), pubkey, "1.0.1"))
      .toThrow(/verification failed/);
    expect(() => verifyUpdaterSignature(installer, encode(raw.split("\n").slice(0, 3).join("\n")), pubkey))
      .toThrow(/structure/);
    const lines = raw.trim().split("\n");
    lines[1] = Buffer.from("Ed").toString("base64");
    expect(() => verifyUpdaterSignature(installer, encode(lines.join("\n")), pubkey)).toThrow(/packet/);
    const unknown = signed("XX");
    expect(() => verifyUpdaterSignature(unknown.installer, unknown.sig, unknown.pubkey)).toThrow(/algorithm/);
    expect(() => verifyUpdaterSignature(installer, "bad-base64!", pubkey)).toThrow(/base64/);
  });
});
