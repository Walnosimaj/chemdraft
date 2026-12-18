// Shared offline Tauri updater contract for Windows. The Minisign verifier and the public-key loader
// are platform-neutral and live in updater-signature.mjs (Linux uses the same key); they are
// re-exported here unchanged so every Windows caller keeps its import.
export {
  loadUpdaterPublicKey,
  RELEASE_DOWNLOAD_BASE,
  signedVersionOf,
  verifyUpdaterSignature,
  verifyUpdaterSignatureVersion
} from "./updater-signature.mjs";

// tauri-plugin-updater's NSIS-specific platform key, as emitted by the manifest generator.
export const WINDOWS_PLATFORM_KEY = "windows-x86_64-nsis";
