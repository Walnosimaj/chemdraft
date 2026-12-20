import type { PathOrFileDescriptor } from "node:fs";

export const RELEASE_DOWNLOAD_BASE: "https://github.com/jgassens/ChemDraft/releases/download";
export const WINDOWS_UPDATER_CONFIG: URL;
export const LINUX_UPDATER_CONFIG: URL;

export function loadUpdaterPublicKey(config?: PathOrFileDescriptor, label?: string): string;
export function loadLinuxUpdaterPublicKey(options?: { windowsConfig?: PathOrFileDescriptor; linuxConfig?: string | URL }): string;
/** Returns the verified trusted comment. */
export function verifyUpdaterSignature(installer: Buffer, encodedSignature: string, encodedPublicKey: string): string;
export function signedVersionOf(trustedComment: string): string | undefined;
/** Returns the signed version, which is always `version`. */
export function verifyUpdaterSignatureVersion(installer: Buffer, encodedSignature: string, encodedPublicKey: string, version: string): string;
export function verifyUpdaterFiles(files: readonly string[], publicKey: string, version: string): readonly string[];
export function main(args: readonly string[], options?: { log?: (message: string) => void }): void;
/** Whether this file is the script Node was started with; throws when that cannot be told. */
export function isMainModule(scriptPath?: string, modulePath?: string, realpath?: (path: string) => string): boolean;
