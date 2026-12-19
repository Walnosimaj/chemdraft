#!/usr/bin/env node
/**
 * Build large plugin-package test fixtures for hands-on testing of the package size limit (200 MiB by default).
 *
 *   node scripts/plugin-test/make-large-plugin-packages.mjs --base <package.zip from pnpm plugin:package> [--out <dir>] [--scale <bytes per MiB>] [--limit-mib <MiB>]
 *
 * Writes only into `--out`. When `--out` is omitted a new folder is created under `os.tmpdir()` and its
 * path is printed. Never imported by the app or any bundle.
 *
 * `--base` is a package built by `pnpm plugin:package`. Its entries are copied unchanged (same
 * compression method, same compressed bytes) into each output, and one extra entry is added:
 *
 * Every size derives from one limit, `--limit-mib` (default 200, the package limit ChemDraft enforces):
 *
 *   big-near.zip          models/weights.bin  (limit - 10) MiB random, stored
 *   big-near-deflate.zip  models/weights.bin  (limit - 10) MiB random, deflated (level 1)
 *   big-limit.zip         models/weights.bin  stored, sized so the whole .zip is exactly the limit (200 MiB = 209,715,200 bytes)
 *   big-over.zip          models/weights.bin  (limit + 1) MiB random, stored (zip is over the package limit)
 *   bomb.zip              models/zeros.bin    64 MiB of zeros, deflated (level 9), far over 200:1
 *
 * Each zip gets `<name>.zip.sha256` (`<lowercase hex>  <name>.zip\n`) and a `SHA256SUMS` lists them all.
 *
 * `--scale` is the number of bytes in a "MiB" (default 1048576). `--scale 1024` shrinks every size 1024x
 * (the limit the same way) so a run takes seconds. `--limit-mib` changes the one limit everything derives from.
 *
 * Only Node built-ins. No bash, no zip tool, no Zip64: every size stays below 4 GiB. Paths use `node:path`
 * only. All writes are positional (never rely on the file offset), so behaviour is the same on macOS,
 * Linux and Windows. The weights are streamed in 1 MiB chunks (`chunkBytes`, injectable for tests), so at most one chunk is ever in memory.
 *
 * Manifest note: `manifest.json` carries no file list or hashes (see `PackagedPluginProvenanceSchema` in
 * `packages/plugin-api/src/packageManifest.ts`), and `inspectPluginPackage` accepts any extra path inside
 * the package, so the base manifest is copied byte for byte. Integrity of the extra file is covered by the
 * archive's own per-entry CRC-32 and the `.zip.sha256` sidecar.
 */
import { createHash, randomFillSync } from "node:crypto";
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  writeFileSync,
  writeSync
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

export const DEFAULT_SCALE = 1024 * 1024;
/** The package limit ChemDraft enforces (`maxCompressedBytes`), in MiB. Every package size derives from it. */
export const DEFAULT_LIMIT_MIB = 200;
/** big-near is this many MiB of weights under the limit. */
export const NEAR_MARGIN_MIB = 10;
/** big-over is this many MiB of weights over the limit. */
export const OVER_MARGIN_MIB = 1;

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const UINT32_MAX = 0xffffffff;
/** Default streaming chunk. Tests pass a smaller `chunkBytes` so a small scale still spans several chunks. */
export const DEFAULT_CHUNK_BYTES = 1024 * 1024;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_STRONG_ENCRYPTION = 0x0040;
/** 1980-01-01 00:00:00 in DOS date/time, for the entries this tool adds. */
const DOS_TIME = 0;
const DOS_DATE = 0x0021;

// ---------------------------------------------------------------------------------------------
// CRC-32
// ---------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

/** Running CRC-32. `zlib.crc32` exists from Node 22.2; older Node falls back to a table. */
export function crc32Update(previous, bytes) {
  if (typeof zlib.crc32 === "function") return zlib.crc32(bytes, previous) >>> 0;
  let crc = ~previous >>> 0;
  for (let index = 0; index < bytes.length; index++) crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

// ---------------------------------------------------------------------------------------------
// Reading the base package (plain zip, no Zip64)
// ---------------------------------------------------------------------------------------------

/** Parse the central directory of a plain zip and return its entries with their raw compressed bytes. */
export function readBaseEntries(zip) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  if (zip.byteLength < 22) throw new Error("The base file is too small to be a zip.");
  let eocd = -1;
  for (let at = zip.byteLength - 22; at >= Math.max(0, zip.byteLength - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === EOCD_SIG && at + 22 + view.getUint16(at + 20, true) === zip.byteLength) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new Error("The base file has no zip central directory.");
  if (eocd >= 20 && view.getUint32(eocd - 20, true) === ZIP64_LOCATOR_SIG) {
    throw new Error("The base zip uses Zip64, which this tool does not support.");
  }
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === UINT32_MAX) throw new Error("The base zip uses Zip64, which this tool does not support.");
  if (cdOffset + cdSize > zip.byteLength) throw new Error("The base zip's central directory is truncated.");

  const entries = [];
  let cursor = cdOffset;
  for (let index = 0; index < count; index++) {
    if (view.getUint32(cursor, true) !== CENTRAL_SIG) throw new Error(`Base directory entry ${index + 1} is unreadable.`);
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const entry = {
      name: zip.subarray(cursor + 46, cursor + 46 + nameLength),
      versionMadeBy: view.getUint16(cursor + 4, true),
      versionNeeded: view.getUint16(cursor + 6, true),
      flags,
      method,
      time: view.getUint16(cursor + 12, true),
      date: view.getUint16(cursor + 14, true),
      crc: view.getUint32(cursor + 16, true),
      compressedSize: view.getUint32(cursor + 20, true),
      uncompressedSize: view.getUint32(cursor + 24, true),
      internalAttrs: view.getUint16(cursor + 36, true),
      externalAttrs: view.getUint32(cursor + 38, true),
      data: undefined
    };
    const localOffset = view.getUint32(cursor + 42, true);
    if (flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) throw new Error("The base zip has an encrypted entry.");
    if (entry.compressedSize === UINT32_MAX || entry.uncompressedSize === UINT32_MAX || localOffset === UINT32_MAX) {
      throw new Error("The base zip uses Zip64, which this tool does not support.");
    }
    if (view.getUint32(localOffset, true) !== LOCAL_SIG) throw new Error(`Base entry ${index + 1} has no local header.`);
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    if (dataStart + entry.compressedSize > zip.byteLength) throw new Error(`Base entry ${index + 1} is truncated.`);
    entry.data = zip.subarray(dataStart, dataStart + entry.compressedSize);
    entries.push(entry);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

function writeAt(fd, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    done += writeSync(fd, buffer, done, buffer.length - done, position + done);
  }
}

function localHeader(entry, crc, compressedSize, uncompressedSize) {
  const header = Buffer.alloc(30 + entry.name.length);
  header.writeUInt32LE(LOCAL_SIG, 0);
  header.writeUInt16LE(entry.versionNeeded, 4);
  header.writeUInt16LE(entry.flags & ~FLAG_DATA_DESCRIPTOR, 6);
  header.writeUInt16LE(entry.method, 8);
  header.writeUInt16LE(entry.time, 10);
  header.writeUInt16LE(entry.date, 12);
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(compressedSize, 18);
  header.writeUInt32LE(uncompressedSize, 22);
  header.writeUInt16LE(entry.name.length, 26);
  header.writeUInt16LE(0, 28);
  Buffer.from(entry.name).copy(header, 30);
  return header;
}

function centralRecord(entry, localOffset) {
  const record = Buffer.alloc(46 + entry.name.length);
  record.writeUInt32LE(CENTRAL_SIG, 0);
  record.writeUInt16LE(entry.versionMadeBy, 4);
  record.writeUInt16LE(entry.versionNeeded, 6);
  record.writeUInt16LE(entry.flags & ~FLAG_DATA_DESCRIPTOR, 8);
  record.writeUInt16LE(entry.method, 10);
  record.writeUInt16LE(entry.time, 12);
  record.writeUInt16LE(entry.date, 14);
  record.writeUInt32LE(entry.crc, 16);
  record.writeUInt32LE(entry.compressedSize, 20);
  record.writeUInt32LE(entry.uncompressedSize, 24);
  record.writeUInt16LE(entry.name.length, 28);
  record.writeUInt16LE(entry.internalAttrs, 36);
  record.writeUInt32LE(entry.externalAttrs, 38);
  record.writeUInt32LE(localOffset, 42);
  Buffer.from(entry.name).copy(record, 46);
  return record;
}

/**
 * Stream one new entry (`size` uncompressed bytes from `fill`) at `position`, then patch its local header
 * with the CRC and sizes. Returns the finished entry descriptor and the position after its data.
 * `spec.write(fd, buffer, position)` replaces the positional writer (tests inject failures).
 */
export async function writeStreamedEntry(fd, position, spec) {
  const { name, size, method, level, fill, chunkBytes = DEFAULT_CHUNK_BYTES, write = writeAt } = spec;
  const nameBytes = Buffer.from(name, "utf8");
  const entry = {
    name: nameBytes,
    versionMadeBy: 20,
    versionNeeded: 20,
    flags: 0,
    method,
    time: DOS_TIME,
    date: DOS_DATE,
    crc: 0,
    compressedSize: 0,
    uncompressedSize: size,
    internalAttrs: 0,
    externalAttrs: 0
  };
  const localOffset = position;
  const header = localHeader(entry, 0, 0, 0);
  writeAt(fd, header, position);
  const dataStart = position + header.length;
  let written = 0;
  const sink = (chunk) => {
    write(fd, chunk, dataStart + written);
    written += chunk.length;
  };

  const deflater = method === 8 ? zlib.createDeflateRaw({ level }) : undefined;
  let finished;
  let failure;
  if (deflater) {
    finished = new Promise((resolveDone, rejectDone) => {
      const fail = (error) => {
        failure ??= error;
        deflater.destroy();
        rejectDone(error);
      };
      // A write error (disk full, bad descriptor) inside the data handler would otherwise be thrown
      // from an event emitter and escape the promise chain; fail the entry cleanly instead.
      deflater.on("data", (chunk) => {
        if (failure) return;
        try {
          sink(chunk);
        } catch (error) {
          fail(error);
        }
      });
      deflater.on("end", resolveDone);
      deflater.on("error", fail);
    });
    finished.catch(() => {}); // observed below; avoids an unhandled rejection while the loop is still writing
  }

  // One buffer is reused for every chunk. zlib may hold a written Buffer by reference until it has
  // processed it, so the buffer is refilled only after the write callback says zlib is finished with it
  // (this also paces the loop, so no separate "drain" wait is needed).
  const chunk = Buffer.alloc(Math.min(chunkBytes, Math.max(size, 1)));
  let crc = 0;
  for (let done = 0, index = 0; done < size; index++) {
    if (failure) throw failure;
    const view = chunk.subarray(0, Math.min(chunk.length, size - done));
    fill(view, index);
    crc = crc32Update(crc, view);
    if (deflater) {
      // Wait until zlib has consumed this chunk (callback) before the buffer is refilled.
      await new Promise((resolveWrite, rejectWrite) => {
        deflater.write(view, (error) => (error ? rejectWrite(error) : resolveWrite()));
      }).catch((error) => {
        throw failure ?? error;
      });
    } else {
      sink(view);
    }
    done += view.length;
  }
  if (deflater) {
    deflater.end();
    await finished;
  }

  entry.crc = crc;
  entry.compressedSize = written;
  if (written > UINT32_MAX || size > UINT32_MAX) throw new Error(`"${name}" is too large for a non-Zip64 archive.`);
  writeAt(fd, localHeader(entry, crc, written, size), localOffset);
  return { entry, localOffset, end: dataStart + written };
}

/** Exact size of the finished zip for these base entries plus one new entry with `newDataBytes` of data. */
export function archiveSize(baseEntries, newName, newDataBytes) {
  const nameBytes = Buffer.byteLength(newName, "utf8");
  let total = 22;
  for (const entry of baseEntries) total += 30 + entry.name.length + entry.compressedSize + 46 + entry.name.length;
  return total + 30 + nameBytes + newDataBytes + 46 + nameBytes;
}

function sha256File(path) {
  const fd = openSync(path, "r");
  try {
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(DEFAULT_CHUNK_BYTES);
    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      hash.update(chunk.subarray(0, read));
    }
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

async function buildZip(path, baseEntries, spec) {
  const newName = Buffer.from(spec.name, "utf8");
  if (baseEntries.some((entry) => Buffer.compare(Buffer.from(entry.name), newName) === 0)) {
    throw new Error(`The base package already contains "${spec.name}".`);
  }
  const fd = openSync(path, "w+");
  try {
    let position = 0;
    const centrals = [];
    for (const entry of baseEntries) {
      const header = localHeader(entry, entry.crc, entry.compressedSize, entry.uncompressedSize);
      writeAt(fd, header, position);
      writeAt(fd, entry.data, position + header.length);
      centrals.push(centralRecord({ ...entry }, position));
      position += header.length + entry.data.length;
    }
    const added = await writeStreamedEntry(fd, position, spec);
    centrals.push(centralRecord(added.entry, added.localOffset));
    position = added.end;

    const centralOffset = position;
    for (const record of centrals) {
      writeAt(fd, record, position);
      position += record.length;
    }
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(EOCD_SIG, 0);
    eocd.writeUInt16LE(centrals.length, 8);
    eocd.writeUInt16LE(centrals.length, 10);
    eocd.writeUInt32LE(position - centralOffset, 12);
    eocd.writeUInt32LE(centralOffset, 16);
    writeAt(fd, eocd, position);
    position += eocd.length;
    if (position > UINT32_MAX || fstatSync(fd).size !== position) {
      throw new Error(`Unexpected archive size ${position} for ${path}.`);
    }
    return { bytes: position, added: added.entry };
  } finally {
    closeSync(fd);
  }
}

const randomFill = (buffer) => void randomFillSync(buffer);
const zeroFill = (buffer) => void buffer.fill(0);

/**
 * Build all five packages. Returns one record per package and writes the sidecars and SHA256SUMS.
 *
 * @param {{ base: string, out?: string, scale?: number, limitMib?: number, chunkBytes?: number, log?: (line: string) => void }} options
 */
export async function makeLargePluginPackages(options) {
  const {
    base,
    out,
    scale = DEFAULT_SCALE,
    limitMib = DEFAULT_LIMIT_MIB,
    chunkBytes = DEFAULT_CHUNK_BYTES,
    log = () => {}
  } = options;
  if (!Number.isSafeInteger(scale) || scale < 1) throw new Error("--scale must be a positive integer.");
  if (!Number.isSafeInteger(limitMib) || limitMib <= NEAR_MARGIN_MIB) {
    throw new Error(`--limit-mib must be a whole number above ${NEAR_MARGIN_MIB}.`);
  }
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 1) throw new Error("chunkBytes must be a positive integer.");
  if (!base) throw new Error("--base is required.");
  const basePath = resolve(base);
  if (!existsSync(basePath)) throw new Error(`Base package not found: ${basePath}`);
  const baseEntries = readBaseEntries(readFileSync(basePath));
  if (!baseEntries.some((entry) => Buffer.from(entry.name).toString("utf8") === "manifest.json")) {
    throw new Error("The base zip has no manifest.json, so it is not a plugin package built by `pnpm plugin:package`.");
  }
  // Only ever write inside the requested folder; with no --out, inside a fresh folder under the OS temp dir.
  let outDir;
  if (out) {
    outDir = resolve(out);
    mkdirSync(outDir, { recursive: true });
  } else {
    outDir = mkdtempSync(join(tmpdir(), "chemdraft-large-plugin-packages-"));
  }

  const mib = (count) => count * scale;
  const limitTarget = mib(limitMib);
  const limitWeights = limitTarget - archiveSize(baseEntries, "models/weights.bin", 0);
  if (limitWeights <= 0) {
    throw new Error(`The base package is too large for --scale ${scale}: it alone exceeds ${limitTarget} bytes.`);
  }
  const plans = [
    { name: "big-near", entry: "models/weights.bin", size: mib(limitMib - NEAR_MARGIN_MIB), method: 0, fill: randomFill },
    {
      name: "big-near-deflate",
      entry: "models/weights.bin",
      size: mib(limitMib - NEAR_MARGIN_MIB),
      method: 8,
      level: 1,
      fill: randomFill
    },
    { name: "big-limit", entry: "models/weights.bin", size: limitWeights, method: 0, fill: randomFill, expectBytes: limitTarget },
    { name: "big-over", entry: "models/weights.bin", size: mib(limitMib + OVER_MARGIN_MIB), method: 0, fill: randomFill },
    { name: "bomb", entry: "models/zeros.bin", size: mib(64), method: 8, level: 9, fill: zeroFill }
  ];

  const results = [];
  const sums = [];
  for (const plan of plans) {
    const fileName = `${plan.name}.zip`;
    const zipPath = join(outDir, fileName);
    const { bytes, added } = await buildZip(zipPath, baseEntries, {
      name: plan.entry,
      size: plan.size,
      method: plan.method,
      level: plan.level,
      fill: plan.fill,
      chunkBytes
    });
    if (plan.expectBytes !== undefined && bytes !== plan.expectBytes) {
      throw new Error(`${fileName} is ${bytes} bytes, expected exactly ${plan.expectBytes}.`);
    }
    const sha256 = sha256File(zipPath);
    const line = `${sha256}  ${fileName}\n`;
    writeFileSync(`${zipPath}.sha256`, line);
    sums.push(line);
    const ratio = added.compressedSize === 0 ? Infinity : added.uncompressedSize / added.compressedSize;
    results.push({
      name: fileName,
      path: zipPath,
      bytes,
      sha256,
      entry: plan.entry,
      entryBytes: added.uncompressedSize,
      entryCompressedBytes: added.compressedSize,
      ratio
    });
    log(
      `${fileName.padEnd(21)} ${String(bytes).padStart(12)} bytes  ${plan.entry} ${added.uncompressedSize} -> ` +
        `${added.compressedSize} (${ratio.toFixed(1)}:1)  sha256 ${sha256}`
    );
  }
  writeFileSync(join(outDir, "SHA256SUMS"), sums.join(""));
  log(`Wrote ${results.length} packages, their .zip.sha256 sidecars and SHA256SUMS to ${outDir}`);
  log(`Limit for this run: ${limitTarget} bytes per package (${limitMib} x ${scale}).`);
  return results;
}

// ---------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------

const USAGE =
  "Usage: node scripts/plugin-test/make-large-plugin-packages.mjs --base <package.zip from pnpm plugin:package> [--out <dir>] [--scale <bytes per MiB>] [--limit-mib <MiB>]";

/** Bad command-line arguments: exit 2. Everything else that fails at run time exits 1. */
class UsageError extends Error {}

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === "--base" || flag === "--out" || flag === "--scale" || flag === "--limit-mib") {
      const value = argv[++index];
      if (value === undefined) throw new UsageError(`${flag} needs a value.`);
      parsed[flag === "--limit-mib" ? "limitMib" : flag.slice(2)] = value;
    } else {
      throw new UsageError(`Unknown argument "${flag}".`);
    }
  }
  if (parsed.scale !== undefined) {
    if (!/^[1-9][0-9]*$/.test(parsed.scale)) throw new UsageError("--scale must be a positive integer.");
    parsed.scale = Number(parsed.scale);
  }
  if (parsed.limitMib !== undefined) {
    if (!/^[1-9][0-9]*$/.test(parsed.limitMib) || Number(parsed.limitMib) <= NEAR_MARGIN_MIB) {
      throw new UsageError(`--limit-mib must be a whole number above ${NEAR_MARGIN_MIB}.`);
    }
    parsed.limitMib = Number(parsed.limitMib);
  }
  if (parsed.base === undefined) throw new UsageError("--base is required.");
  return parsed;
}

/** True when this file is the script node was started with, also through a symlinked path. */
export function isMainModule(argv1 = process.argv[1], moduleUrl = import.meta.url) {
  if (argv1 === undefined) return false;
  try {
    return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${basename(process.argv[1])}: ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exitCode = 2;
  }
  if (args) {
    try {
      await makeLargePluginPackages({ ...args, log: (line) => console.log(line) });
    } catch (error) {
      console.error(`${basename(process.argv[1])}: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
