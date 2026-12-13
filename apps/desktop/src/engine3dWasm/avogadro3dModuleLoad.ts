/**
 * Starts the Emscripten glue so that a module that fails to load fails one promise, the one
 * returned, and nothing else: no unhandled rejection escapes the worker.
 *
 * Left to itself, the glue's failed instantiation calls `abort`, which rejects an internal ready
 * promise that nothing can await (the factory rejects before returning it), and its `createWasm`
 * rejects that promise again on the way out. Either escapes as an unhandled rejection. So, as the
 * build-time guard does (tools/engine3d-module/pinGuard.ts, `avogadro3dNodeHandshake`):
 * - the bytes are compiled here first, and instantiated here through the glue's `instantiateWasm`
 *   hook, so the glue's own instantiation (and its `createWasm` catch) never runs; every failure,
 *   a link error or a start function that traps, goes to `refused`;
 * - `onAbort` records the refusal and throws. The glue's `abort` calls `onAbort` before it rejects
 *   the ready promise, so the throw unwinds the abort from there and the ready promise is never
 *   rejected.
 * The caller awaits whichever of the factory and `refused` settles first. A factory left pending
 * after a refusal holds nothing that rejects; the session's worker is ended anyway.
 */

/** The glue options this load adds to the factory's own. */
export interface Avogadro3dLoadHooks {
  onAbort(what: unknown): never;
  instantiateWasm(
    imports: WebAssembly.Imports,
    receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => unknown
  ): Record<string, never>;
}

/**
 * Compiles `wasmBinary`, then runs `start` (which calls the glue's factory with `hooks` spread into
 * its options) and resolves with what the factory resolves, or rejects with the first failure of
 * the compile, the instantiation, an abort or the factory itself.
 */
export async function loadAvogadro3dModule<T>(
  wasmBinary: Uint8Array,
  start: (hooks: Avogadro3dLoadHooks) => Promise<T>
): Promise<T> {
  const compiled = await WebAssembly.compile(wasmBinary as Uint8Array<ArrayBuffer>);
  let refuse: (reason: unknown) => void = () => undefined;
  const refused = new Promise<never>((_resolve, reject) => {
    refuse = reject;
  });
  // The race below awaits `refused`; a refusal after the race settled (an abort while the module
  // runs, which also throws to its caller) is already reported and must not escape on its own.
  refused.catch(() => undefined);
  const hooks: Avogadro3dLoadHooks = {
    onAbort(what) {
      const aborted = new Error(`the module aborted: ${String(what)}`);
      refuse(aborted);
      throw aborted;
    },
    instantiateWasm(imports, receive) {
      WebAssembly.instantiate(compiled, imports).then(instance => {
        receive(instance, compiled);
      }).catch(refuse);
      return {};
    }
  };
  return Promise.race([start(hooks), refused]);
}
