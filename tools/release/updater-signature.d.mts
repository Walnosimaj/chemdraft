import type { PathOrFileDescriptor } from "node:fs";

export const RELEASE_DOWNLOAD_BASE: "https://github.com/jgassens/ChemDraft/releases/download";
export const WINDOWS_UPDATER_CONFIG: URL;
export const LINUX_UPDATER_CONFIG: URL;

export function loadUpdaterPublicKey(config?: PathOrFileDescriptor, label?: string): string;
export function loadLinuxUpdaterPublicKey(options?: { windowsConfig?: PathOrFileDescriptor; linuxConfig?: string | URL }): string;
export function verifyUpdaterSignature(installer: Buffer, encodedSignature: string, encodedPublicKey: string): void;
export function verifyUpdaterFiles(files: readonly string[], publicKey: string): readonly string[];
export function main(args: readonly string[], options?: { log?: (message: string) => void }): void;
