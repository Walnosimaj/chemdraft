export declare const DEFAULT_SCALE: number;
export declare const PACKAGE_LIMIT_MIB: number;

export interface LargePluginPackageResult {
  /** File name, such as `big-limit.zip`. */
  name: string;
  /** Absolute path of the written zip. */
  path: string;
  bytes: number;
  sha256: string;
  /** Path of the entry this tool added. */
  entry: string;
  entryBytes: number;
  entryCompressedBytes: number;
  /** Uncompressed over compressed size of the added entry. */
  ratio: number;
}

export interface MakeLargePluginPackagesOptions {
  /** A package zip built by `pnpm plugin:package`. */
  base: string;
  /** Output folder. When omitted a new folder under `os.tmpdir()` is created. */
  out?: string;
  /** Bytes per "MiB" (default 1048576). */
  scale?: number;
  log?: (line: string) => void;
}

export declare function makeLargePluginPackages(
  options: MakeLargePluginPackagesOptions
): Promise<LargePluginPackageResult[]>;
export declare function crc32Update(previous: number, bytes: Uint8Array): number;
