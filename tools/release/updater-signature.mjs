#!/usr/bin/env node
// Platform-neutral Tauri updater signature check: Tauri's base64-wrapped Minisign `.sig` against the
// checked-in updater public key. Windows and Linux use one signing key (TAURI_SIGNING_PRIVATE_KEY), so
// both verify against `plugins.updater.pubkey` in tauri.windows.conf.json. Tauri CLI has no
// `signer verify` command; this uses Node's Ed25519 and BLAKE2b-512 primitives and checks both the
// file signature and Minisign's authenticated comment, including the key ID.
//
//   node tools/release/updater-signature.mjs [--platform windows|linux] <file>...
//
// Verifies each `<file>.sig` over the bytes of `<file>` and exits non-zero on the first failure.
import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_DOWNLOAD_BASE = "https://github.com/jgassens/ChemDraft/releases/download";
export const WINDOWS_UPDATER_CONFIG = new URL("../../apps/desktop/src-tauri/tauri.windows.conf.json", import.meta.url);
export const LINUX_UPDATER_CONFIG = new URL("../../apps/desktop/src-tauri/tauri.linux.conf.json", import.meta.url);

export function loadUpdaterPublicKey(config = WINDOWS_UPDATER_CONFIG, label = "tauri.windows.conf.json") {
  const key = JSON.parse(readFileSync(config, "utf8"))?.plugins?.updater?.pubkey;
  if (typeof key !== "string" || !key.trim()) throw new Error(`${label}: plugins.updater.pubkey: expected a nonempty updater public key`);
  return key;
}

/**
 * The key a Linux updater signature must verify against: the Windows key (one signing key for both).
 * When tauri.linux.conf.json carries its own pubkey it must be that same key, or the app would reject
 * every update CI signs.
 */
export function loadLinuxUpdaterPublicKey({ windowsConfig = WINDOWS_UPDATER_CONFIG, linuxConfig = LINUX_UPDATER_CONFIG } = {}) {
  const key = loadUpdaterPublicKey(windowsConfig);
  if (existsSync(linuxConfig)) {
    const linuxKey = JSON.parse(readFileSync(linuxConfig, "utf8"))?.plugins?.updater?.pubkey;
    if (linuxKey !== undefined && (typeof linuxKey !== "string" || linuxKey.trim() !== key.trim())) {
      throw new Error("tauri.linux.conf.json: plugins.updater.pubkey must be the same key as tauri.windows.conf.json");
    }
  }
  return key;
}

function decode(value) {
  const trimmed = value.trim();
  const bytes = Buffer.from(trimmed, "base64");
  if (!bytes.length || bytes.toString("base64") !== trimmed) throw new Error("Invalid Minisign base64 encoding.");
  return bytes;
}

/** @param {Buffer} installer @param {string} encodedSignature @param {string} encodedPublicKey */
export function verifyUpdaterSignature(installer, encodedSignature, encodedPublicKey) {
  const publicLines = decode(encodedPublicKey).toString("utf8").trim().split(/\r?\n/);
  const signatureLines = decode(encodedSignature).toString("utf8").trim().split(/\r?\n/);
  if (publicLines.length !== 2 || signatureLines.length !== 4 ||
      !publicLines[0].startsWith("untrusted comment: ") ||
      !signatureLines[0].startsWith("untrusted comment: ") ||
      !signatureLines[2].startsWith("trusted comment: ")) {
    throw new Error("Invalid Minisign key or signature structure.");
  }
  const key = decode(publicLines[1]);
  const signature = decode(signatureLines[1]);
  const globalSignature = decode(signatureLines[3]);
  if (key.length !== 42 || key.subarray(0, 2).toString() !== "Ed" ||
      signature.length !== 74 || globalSignature.length !== 64) {
    throw new Error("Invalid Minisign key or signature packet.");
  }
  if (!key.subarray(2, 10).equals(signature.subarray(2, 10))) throw new Error("Updater signature key ID mismatch.");
  const algorithm = signature.subarray(0, 2).toString();
  if (algorithm !== "Ed" && algorithm !== "ED") throw new Error("Unsupported Minisign signature algorithm.");
  // DER SubjectPublicKeyInfo prefix for a raw Ed25519 public key (RFC 8410).
  const publicKey = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.subarray(10)]),
    format: "der",
    type: "spki"
  });
  const message = algorithm === "ED" ? createHash("blake2b512").update(installer).digest() : installer;
  const fileSignature = signature.subarray(10);
  const comment = Buffer.from(signatureLines[2].slice("trusted comment: ".length));
  if (!verify(null, message, publicKey, fileSignature) ||
      !verify(null, Buffer.concat([fileSignature, comment]), publicKey, globalSignature)) {
    throw new Error("Updater signature verification failed: installer or authenticated comment changed.");
  }
}

/** Verify `<file>.sig` over each file's bytes. Returns the files verified. */
export function verifyUpdaterFiles(files, publicKey) {
  if (!files.length) throw new Error("No files to verify.");
  for (const file of files) {
    const signaturePath = `${file}.sig`;
    if (!existsSync(signaturePath)) throw new Error(`${file}: no updater signature at ${signaturePath}`);
    try {
      verifyUpdaterSignature(readFileSync(file), readFileSync(signaturePath, "utf8"), publicKey);
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return files;
}

export function main(args, { log = console.log } = {}) {
  let platform = "windows";
  const files = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--platform") platform = args[++index];
    else files.push(resolve(args[index]));
  }
  if (platform !== "windows" && platform !== "linux") throw new Error(`Unknown platform "${platform}": use windows or linux.`);
  if (!files.length) throw new Error("Usage: updater-signature.mjs [--platform windows|linux] <file>...");
  const key = platform === "linux" ? loadLinuxUpdaterPublicKey() : loadUpdaterPublicKey();
  for (const file of verifyUpdaterFiles(files, key)) log(`Updater signature verified: ${file}`);
}

// Compare real paths: run through a symlinked path, a plain comparison would skip main() and exit 0
// without verifying anything.
function isMainModule() {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
}

if (isMainModule()) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`updater-signature: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
