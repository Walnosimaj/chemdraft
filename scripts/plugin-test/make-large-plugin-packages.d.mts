export declare const DEFAULT_SCALE: number;
/** The package limit ChemDraft enforces, in MiB; every package size derives from it. */
export declare const DEFAULT_LIMIT_MIB: number;
export declare const NEAR_MARGIN_MIB: number;
export declare const OVER_MARGIN_MIB: number;
export declare const DEFAULT_CHUNK_BYTES: number;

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
  /** The one package limit, in MiB, that every size derives from (default 200; must be above 10). */
  limitMib?: number;
  /** Streaming chunk size in bytes (default 1 MiB). Smaller values make a small scale span several chunks. */
  chunkBytes?: number;
  log?: (line: string) => void;
}

export declare function makeLargePluginPackages(
  options: MakeLargePluginPackagesOptions
): Promise<LargePluginPackageResult[]>;
export declare function crc32Update(previous: number, bytes: Uint8Array): number;

export interface BaseZipEntry {
  name: Uint8Array;
  versionMadeBy: number;
  versionNeeded: number;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  internalAttrs: number;
  externalAttrs: number;
  /** The entry's raw (still compressed) data. */
  data: Uint8Array;
}
export declare function readBaseEntries(zip: Uint8Array): BaseZipEntry[];
export declare function archiveSize(
  baseEntries: ReadonlyArray<Pick<BaseZipEntry, "name" | "compressedSize">>,
  newName: string,
  newDataBytes: number
): number;

export interface StreamedEntrySpec {
  name: string;
  size: number;
  /** 0 stored, 8 deflated. */
  method: 0 | 8;
  level?: number;
  fill: (buffer: Uint8Array, chunkIndex: number) => void;
  chunkBytes?: number;
  /** Replaces the positional writer; used by tests to inject write failures. */
  write?: (fd: number, buffer: Uint8Array, position: number) => void;
}
export declare function writeStreamedEntry(
  fd: number,
  position: number,
  spec: StreamedEntrySpec
): Promise<{
  entry: Omit<BaseZipEntry, "data">;
  localOffset: number;
  end: number;
}>;

/** True when `argv1` is this module, also through a symlinked path. */
export declare function isMainModule(argv1?: string, moduleUrl?: string): boolean;
