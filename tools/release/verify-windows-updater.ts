/** Verify Tauri's base64-wrapped Minisign .sig against the checked-in updater public key.
 * Tauri CLI has no `signer verify` command. Use Node's Ed25519 and BLAKE2b-512 primitives;
 * verify both the file signature and Minisign's authenticated comment, including the key ID, and
 * require the signed version (`version:` in the trusted comment) to be the installer's version.
 *
 *   pnpm exec tsx tools/release/verify-windows-updater.ts <installer.exe> [--version <x.y.z>]
 *
 * Without `--version`, the version is read from Tauri's installer name `ChemDraft_<x.y.z>_x64…-setup.exe`.
 */
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadUpdaterPublicKey, verifyUpdaterSignatureVersion } from "./windows-updater.mjs";

export { verifyUpdaterSignature, verifyUpdaterSignatureVersion } from "./windows-updater.mjs";

const VERSION = /^\d+\.\d+\.\d+$/;
const USAGE = "Usage: verify-windows-updater.ts <installer.exe> [--version <x.y.z>]";

/** The version in a Tauri NSIS installer name, `ChemDraft_<x.y.z>_x64[-variant]-setup.exe`. */
export function installerVersion(fileName: string): string | undefined {
  return /^ChemDraft_(\d+\.\d+\.\d+)_x64(?:-[a-z]+)*-setup\.exe$/.exec(fileName)?.[1];
}

export function main(args: readonly string[], { publicKey = () =>
  loadUpdaterPublicKey(resolve("apps/desktop/src-tauri/tauri.windows.conf.json")), log = console.log } = {}): void {
  let version: string | undefined;
  const files: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--version") {
      version = args[++index];
      if (version === undefined) throw new Error(USAGE);
    } else files.push(args[index]);
  }
  if (files.length !== 1) throw new Error(USAGE);
  const installer = resolve(files[0]);
  version ??= installerVersion(basename(installer));
  if (!version) throw new Error(`Cannot tell the version of "${basename(installer)}"; pass --version <x.y.z>.`);
  if (!VERSION.test(version)) throw new Error(`"${version}" is not a version like 1.2.6 (no leading "v").`);
  verifyUpdaterSignatureVersion(readFileSync(installer), readFileSync(`${installer}.sig`, "utf8"), publicKey(), version);
  log(`Updater signature for ${version} verified against tauri.windows.conf.json.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`verify-windows-updater: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
