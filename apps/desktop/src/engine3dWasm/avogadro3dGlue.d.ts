/** The vendored glue wrapped as an ES module by `avogadro3dGlueModule.ts`. */
declare module "*?avogadro3d-module" {
  import type { Avogadro3dModule, Avogadro3dModuleFactoryOptions } from "@chemdraft/avogadro3d-adapter";

  /** The Emscripten options `avogadro3dModuleLoad.ts` adds: its abort and instantiation hooks. */
  interface Avogadro3dGlueLoadOptions {
    onAbort?: (what: unknown) => never;
    instantiateWasm?: (
      imports: WebAssembly.Imports,
      receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => unknown
    ) => Record<string, never>;
  }

  const initAvogadro3dModule: (options?: Avogadro3dModuleFactoryOptions & Avogadro3dGlueLoadOptions) => Promise<Avogadro3dModule>;
  export default initAvogadro3dModule;
}
