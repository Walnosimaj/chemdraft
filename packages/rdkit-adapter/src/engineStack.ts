/**
 * The one loader step every real RDKit instance goes through: it gives the engine an 8 MB stack
 * before its first use.
 *
 * Why: the vendored `RDKit_minimal.wasm` was linked with Emscripten's default 64 KB stack, placed
 * directly above its static data, with no overflow check. SMILES writing and parsing and the
 * canonical tautomer recurse about 64 bytes per atom of traversal depth (a 1,011-atom chain
 * overflows) and InChI about 213 bytes per undefined stereocenter (about 250 overflow). An overflow
 * writes into the engine's static data, after which later calls on ANY molecule trap, return null or
 * an empty string, or loop. The report and probes are in the 1.2.5 engine-poison job notes.
 *
 * How, without vendoring another build (AGENTS.md §6): the pinned bytes are never changed on disk.
 * In memory only, this step
 *   1. checks that the binary has the shape it was pinned with (global 0 is the mutable i32 stack
 *      pointer, defined in the module rather than imported, and the glue names the memory, `malloc`
 *      and `emscripten_stack_get_end` exports),
 *   2. adds ONE export, of global 0, so JavaScript can read and set the stack pointer,
 *   3. compiles that once per loader and instantiates it through the glue's own `instantiateWasm`
 *      hook (so a replacement instance reuses the compiled module and never refetches the bytes),
 *   4. after the glue has finished starting up, allocates 8 MB from the engine's own heap with its
 *      own `malloc` and points the stack pointer at the 16-byte-aligned top of that block.
 * Any check that fails is a load error. The engine never silently runs on its small stack.
 *
 * Self-contained on purpose (type-only imports, erasable syntax only): the desktop's worker and
 * window loaders, Node, and the name-dictionary script (run by plain Node) all import this file.
 */
import type { RdkitMinimalModule, RdkitModuleLoader } from "./conformer";

/** The stack every instance gets: 8 MB. */
export const RDKIT_ENGINE_STACK_BYTES = 8 * 1024 * 1024;

/** The export this step adds for wasm global 0, the engine's stack pointer. */
export const RDKIT_STACK_POINTER_EXPORT = "chemdraft_stack_pointer";

/** The engine could not be started with its large stack. Nothing ran on the small one. */
export class RdkitEngineLoadError extends Error {
  constructor(detail: string, options?: { cause?: unknown }) {
    super(`The chemistry engine could not be started: ${detail}`, options);
    this.name = "RdkitEngineLoadError";
  }
}

/** What the glue's `instantiateWasm` hook receives back. */
type ReceiveInstance = (instance: WebAssembly.Instance, module: WebAssembly.Module) => void;

/** Options the vendored Emscripten factory accepts. Extra keys (print, printErr) pass through. */
export interface RdkitGlueOptions {
  locateFile?: (file: string) => string;
  wasmBinary?: Uint8Array;
  instantiateWasm?: (imports: WebAssembly.Imports, receive: ReceiveInstance) => object;
  [option: string]: unknown;
}

/** The `initRDKitModule` factory the vendored glue declares. */
export type RdkitGlueFactory = (options: RdkitGlueOptions) => Promise<RdkitMinimalModule>;

/** The moved stack of one instance. Exposed for tests only (see `rdkitEngineStackForTesting`). */
export interface RdkitEngineStack {
  /** The exported stack-pointer global. */
  readonly pointer: WebAssembly.Global;
  /** Lowest address of the 8 MB block the stack now grows down into. */
  readonly low: number;
  /** The stack pointer's value when no engine call is running. */
  readonly high: number;
  /** The engine's own 64 KB stack, kept for reference: `[smallEnd, smallBase)`. */
  readonly smallBase: number;
  readonly smallEnd: number;
}

/** Export names the glue assigns, read from its own `assignWasmExports`. */
export interface RdkitGlueExportNames {
  memory: string;
  malloc: string;
  stackEnd: string;
}

const stacks = new WeakMap<object, RdkitEngineStack>();

/** Test-only: the moved stack of a raw (unguarded) module this step loaded. */
export function rdkitEngineStackForTesting(module: object): RdkitEngineStack | undefined {
  return stacks.get(module);
}

/**
 * The export names the vendored glue binds for memory, malloc and the stack end. The glue is minified,
 * so the names are short letters that change with every build; reading them from the glue keeps this
 * step tied to the pair of files it ships with rather than to one build's letters.
 */
export function readGlueExportNames(glueSource: string): RdkitGlueExportNames {
  const find = (pattern: RegExp, what: string): string => {
    const match = pattern.exec(glueSource);
    if (!match?.[1]) throw new RdkitEngineLoadError(`its loader does not name the ${what} export.`);
    return match[1];
  };
  return {
    memory: find(/wasmMemory=wasmExports\["([^"]+)"\]/, "memory"),
    malloc: find(/_malloc=wasmExports\["([^"]+)"\]/, "malloc"),
    stackEnd: find(/_emscripten_stack_get_end=wasmExports\["([^"]+)"\]/, "stack end")
  };
}

class ByteReader {
  readonly bytes: Uint8Array;
  position: number;
  constructor(bytes: Uint8Array, position: number) {
    this.bytes = bytes;
    this.position = position;
  }
  byte(): number {
    if (this.position >= this.bytes.length) throw new RdkitEngineLoadError("its binary ends early.");
    return this.bytes[this.position++]!;
  }
  u32(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const byte = this.byte();
      if (shift === 28 && (byte & 0x70) !== 0) throw new RdkitEngineLoadError("its binary has an invalid number.");
      result |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result >>> 0;
      shift += 7;
      if (shift > 28) throw new RdkitEngineLoadError("its binary has an invalid number.");
    }
  }
  i32(): number {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = this.byte();
      result |= (byte & 0x7f) << shift;
      shift += 7;
    } while ((byte & 0x80) !== 0 && shift < 35);
    if ((byte & 0x80) !== 0) throw new RdkitEngineLoadError("its binary has an invalid number.");
    if (shift < 32 && (byte & 0x40) !== 0) result |= -1 << shift;
    return result | 0;
  }
  skip(count: number): void {
    if (this.position + count > this.bytes.length) throw new RdkitEngineLoadError("its binary ends early.");
    this.position += count;
  }
  name(): string {
    const length = this.u32();
    const start = this.position;
    this.skip(length);
    let text = "";
    for (let i = start; i < start + length; i += 1) text += String.fromCharCode(this.bytes[i]!);
    return text;
  }
}

function encodeU32(value: number): number[] {
  const out: number[] = [];
  let remaining = value >>> 0;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) byte |= 0x80;
    out.push(byte);
  } while (remaining !== 0);
  return out;
}

function skipLimits(reader: ByteReader): void {
  const flags = reader.byte();
  reader.u32();
  if (flags & 0x01) reader.u32();
}

/** The parts of the binary this step checks or edits. */
interface PinnedShape {
  /** Initial value of global 0: the top of the engine's own 64 KB stack. */
  stackBase: number;
  exportSection: { start: number; contentStart: number; end: number };
}

function readPinnedShape(bytes: Uint8Array): PinnedShape {
  if (bytes.length < 8 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new RdkitEngineLoadError("its file is not a WebAssembly binary.");
  }
  if (bytes[4] !== 0x01 || bytes[5] !== 0x00 || bytes[6] !== 0x00 || bytes[7] !== 0x00) {
    throw new RdkitEngineLoadError("its binary has an unexpected version.");
  }
  const reader = new ByteReader(bytes, 8);
  let importedGlobals = 0;
  let stackBase: number | undefined;
  let exportSection: PinnedShape["exportSection"] | undefined;
  while (reader.position < bytes.length) {
    const start = reader.position;
    const id = reader.byte();
    const size = reader.u32();
    const contentStart = reader.position;
    const end = contentStart + size;
    if (end > bytes.length) throw new RdkitEngineLoadError("its binary ends early.");
    if (id === 2) {
      const count = reader.u32();
      for (let i = 0; i < count; i += 1) {
        reader.name();
        reader.name();
        const kind = reader.byte();
        if (kind === 0x00) reader.u32();
        else if (kind === 0x01) { reader.byte(); skipLimits(reader); }
        else if (kind === 0x02) skipLimits(reader);
        else if (kind === 0x03) { reader.byte(); reader.byte(); importedGlobals += 1; }
        else if (kind === 0x04) { reader.byte(); reader.u32(); }
        else throw new RdkitEngineLoadError("its binary imports something unexpected.");
      }
    } else if (id === 6) {
      const count = reader.u32();
      if (importedGlobals !== 0 || count < 1) {
        throw new RdkitEngineLoadError("its stack pointer is not where the pinned build keeps it.");
      }
      const type = reader.byte();
      const mutable = reader.byte();
      const opcode = reader.byte();
      if (type !== 0x7f || mutable !== 0x01 || opcode !== 0x41) {
        throw new RdkitEngineLoadError("its first global is not the mutable 32-bit stack pointer.");
      }
      const value = reader.i32() >>> 0;
      if (reader.byte() !== 0x0b) throw new RdkitEngineLoadError("its stack pointer has an unexpected initializer.");
      stackBase = value;
    } else if (id === 7) {
      exportSection = { start, contentStart, end };
      const count = reader.u32();
      for (let i = 0; i < count; i += 1) {
        const name = reader.name();
        const kind = reader.byte();
        const index = reader.u32();
        if (name === RDKIT_STACK_POINTER_EXPORT) {
          throw new RdkitEngineLoadError("its binary already exports the stack pointer name this loader adds.");
        }
        if (kind === 0x03 && index === 0) {
          throw new RdkitEngineLoadError("its binary already exports the stack pointer, unlike the pinned build.");
        }
      }
    }
    reader.position = end;
  }
  if (stackBase === undefined || stackBase === 0 || stackBase % 16 !== 0) {
    throw new RdkitEngineLoadError("its binary has no usable stack pointer.");
  }
  if (!exportSection) throw new RdkitEngineLoadError("its binary has no exports.");
  return { stackBase, exportSection };
}

/**
 * The pinned bytes with one more export, `chemdraft_stack_pointer`, for global 0. Everything else is
 * byte-for-byte the input. Throws `RdkitEngineLoadError` if the binary is not shaped as pinned.
 */
export function exportStackPointer(bytes: Uint8Array): { bytes: Uint8Array; stackBase: number } {
  const shape = readPinnedShape(bytes);
  const { start, contentStart, end } = shape.exportSection;
  const reader = new ByteReader(bytes, contentStart);
  const count = reader.u32();
  const entries = bytes.subarray(reader.position, end);
  const name = [...RDKIT_STACK_POINTER_EXPORT].map((char) => char.charCodeAt(0));
  const added = [...encodeU32(name.length), ...name, 0x03, 0x00];
  const countBytes = encodeU32(count + 1);
  const payloadLength = countBytes.length + entries.length + added.length;
  const header = [0x07, ...encodeU32(payloadLength)];
  const out = new Uint8Array(start + header.length + payloadLength + (bytes.length - end));
  out.set(bytes.subarray(0, start), 0);
  let at = start;
  out.set(header, at); at += header.length;
  out.set(countBytes, at); at += countBytes.length;
  out.set(entries, at); at += entries.length;
  out.set(added, at); at += added.length;
  out.set(bytes.subarray(end), at);
  return { bytes: out, stackBase: shape.stackBase };
}

interface CompiledEngine {
  module: WebAssembly.Module;
  stackBase: number;
  names: RdkitGlueExportNames;
}

function compileEngine(bytes: Uint8Array, names: RdkitGlueExportNames): Promise<CompiledEngine> {
  const patched = exportStackPointer(bytes);
  return WebAssembly.compile(patched.bytes as Uint8Array<ArrayBuffer>).then((module) => {
    const exports = new Map(WebAssembly.Module.exports(module).map((entry) => [entry.name, entry.kind]));
    const expect = (name: string, kind: string, what: string): void => {
      if (exports.get(name) !== kind) throw new RdkitEngineLoadError(`its binary has no ${what} export.`);
    };
    expect(names.memory, "memory", "memory");
    expect(names.malloc, "function", "malloc");
    expect(names.stackEnd, "function", "stack end");
    expect(RDKIT_STACK_POINTER_EXPORT, "global", "stack pointer");
    return { module, stackBase: patched.stackBase, names };
  });
}

/** Move the stack of a freshly started instance. Runs before any caller can reach the engine. */
function moveStack(instance: WebAssembly.Instance, compiled: CompiledEngine, stackBytes: number): RdkitEngineStack {
  const exports = instance.exports as Record<string, unknown>;
  const pointer = exports[RDKIT_STACK_POINTER_EXPORT];
  const memory = exports[compiled.names.memory];
  const malloc = exports[compiled.names.malloc];
  const stackEnd = exports[compiled.names.stackEnd];
  if (!(pointer instanceof WebAssembly.Global) || !(memory instanceof WebAssembly.Memory) ||
      typeof malloc !== "function" || typeof stackEnd !== "function") {
    throw new RdkitEngineLoadError("its exports are not as pinned.");
  }
  const smallBase = Number(pointer.value) >>> 0;
  const smallEnd = Number(stackEnd()) >>> 0;
  if (smallBase !== compiled.stackBase || smallEnd === 0 || smallEnd >= smallBase) {
    throw new RdkitEngineLoadError("its stack is not where the pinned build keeps it after start-up.");
  }
  const block = Number(malloc(stackBytes)) >>> 0;
  if (block === 0 || block + stackBytes > memory.buffer.byteLength) {
    throw new RdkitEngineLoadError("it could not reserve memory for its stack.");
  }
  const high = ((block + stackBytes) & ~15) >>> 0;
  pointer.value = high | 0;
  if ((Number(pointer.value) >>> 0) !== high) throw new RdkitEngineLoadError("its stack pointer could not be moved.");
  return { pointer, low: block, high, smallBase, smallEnd };
}

export interface LargeStackRdkitLoaderSource {
  /** The vendored glue's source text, read only for the export names it binds. */
  glueSource: string;
  /** Returns the glue's `initRDKitModule` factory. Called at most once per loader. */
  createFactory(): RdkitGlueFactory;
  /**
   * Reads the vendored wasm bytes. Called until it succeeds once; after that the compiled module is
   * reused for every instance this loader creates, replacements included.
   */
  readWasm(): Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;
  /** Extra factory options such as `print` and `printErr`. */
  factoryOptions?: Record<string, unknown>;
  /** Test-only override of the stack size. */
  stackBytes?: number;
}

/**
 * A loader for the vendored RDKit MinimalLib whose every instance runs on an 8 MB stack.
 * The only loader production code may use; `setRdkitModuleLoader` still accepts plain modules and
 * mocks for tests.
 */
export function createLargeStackRdkitLoader(source: LargeStackRdkitLoaderSource): RdkitModuleLoader {
  const stackBytes = source.stackBytes ?? RDKIT_ENGINE_STACK_BYTES;
  if (!Number.isInteger(stackBytes) || stackBytes < 1 << 20 || stackBytes % 16 !== 0) {
    throw new RdkitEngineLoadError("its stack size is invalid.");
  }
  let factory: RdkitGlueFactory | undefined;
  let compiled: Promise<CompiledEngine> | undefined;

  const compiledEngine = (): Promise<CompiledEngine> => {
    compiled ??= (async () => {
      const names = readGlueExportNames(source.glueSource);
      const raw = await source.readWasm();
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      return compileEngine(bytes, names);
    })().catch((error: unknown) => {
      compiled = undefined; // a later load retries the read and compile
      throw error instanceof RdkitEngineLoadError ? error : new RdkitEngineLoadError("its binary could not be read or compiled.", { cause: error });
    });
    return compiled;
  };

  return async (): Promise<RdkitMinimalModule> => {
    const engine = await compiledEngine();
    factory ??= source.createFactory();
    let instance: WebAssembly.Instance | undefined;
    let failInstantiation: (error: unknown) => void = () => {};
    const instantiationFailed = new Promise<never>((_resolve, reject) => { failInstantiation = reject; });
    // Never settles on success; only `failInstantiation` rejects it. Swallow the rejection here so a
    // failure that loses the race below is not reported as unhandled.
    instantiationFailed.catch(() => {});
    const started = factory({
      ...source.factoryOptions,
      instantiateWasm(imports: WebAssembly.Imports, receive: ReceiveInstance): object {
        // Looked up at call time, so a test that observes `WebAssembly.instantiate` still sees this call.
        WebAssembly.instantiate(engine.module, imports)
          .then((created) => {
            instance = created;
            receive(created, engine.module);
          })
          .catch(failInstantiation);
        return {};
      }
    });
    // The glue's own promise never settles if the hook fails, so race it against that failure.
    const module = await Promise.race([started, instantiationFailed]);
    if (!instance) throw new RdkitEngineLoadError("its loader did not use the stack-moving start-up step.");
    stacks.set(module, moveStack(instance, engine, stackBytes));
    return module;
  };
}
