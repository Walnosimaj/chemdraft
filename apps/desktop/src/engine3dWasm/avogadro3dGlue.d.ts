/** The vendored glue wrapped as an ES module by `avogadro3dGlueModule.ts`. */
declare module "*?avogadro3d-module" {
  import type { Avogadro3dModule, Avogadro3dModuleFactoryOptions } from "@chemdraft/avogadro3d-adapter";

  const initAvogadro3dModule: (options?: Avogadro3dModuleFactoryOptions) => Promise<Avogadro3dModule>;
  export default initAvogadro3dModule;
}
