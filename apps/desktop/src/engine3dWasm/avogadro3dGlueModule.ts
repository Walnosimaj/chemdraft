/**
 * Loads the vendored Avogadro 3D glue as an ES module, so the app never evaluates code from a
 * string (no `new Function`, no `eval`): a later Content-Security-Policy without `unsafe-eval`
 * keeps Interactive 3D working.
 *
 * The glue (packages/avogadro3d-adapter/vendor/avogadro3d.js) is Emscripten's UMD output: it
 * declares `var initAvogadro3dModule` and exports it only through CommonJS or AMD. An import of
 * it with the `?avogadro3d-module` query gets it wrapped at build time, the bytes on disk
 * unchanged: one line in front declares the CommonJS/AMD and Node names as `undefined` in the
 * module's own scope, and one line after exports the factory. Shadowing those names makes the glue
 * take its browser path in every host, so a test in Node runs the same code the web view does; in
 * a web view or worker they are undefined anyway. Everything is on the glue's first and last line,
 * so its line numbers are kept.
 *
 * `vite.config.ts` installs the plugin for the app and for worker builds.
 */

export const AVOGADRO3D_GLUE_MODULE_QUERY = "avogadro3d-module";

const vendoredGluePath = /[\\/]avogadro3d-adapter[\\/]vendor[\\/]avogadro3d\.js$/;
const factoryDeclaration = "var initAvogadro3dModule = ";
const shadowedNames = ["process", "require", "module", "exports", "define", "__filename", "__dirname"];

/** The glue source as an ES module whose default export is the module factory. */
export function wrapAvogadro3dGlue(source: string): string {
  if (!source.startsWith(factoryDeclaration)) {
    throw new Error("The vendored Avogadro 3D glue no longer starts with `var initAvogadro3dModule = `; "
      + "update avogadro3dGlueModule.ts for the new Emscripten output.");
  }
  return `var ${shadowedNames.join(", ")}; ${source}\nexport default initAvogadro3dModule;\n`;
}

/** The Vite plugin (structural, so this file needs no Vite types). */
export function avogadro3dGlueModule() {
  return {
    name: "chemdraft-avogadro3d-glue-module",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      const queryAt = id.indexOf("?");
      if (queryAt < 0) return null;
      const query = new URLSearchParams(id.slice(queryAt + 1));
      if (!query.has(AVOGADRO3D_GLUE_MODULE_QUERY)) return null;
      const path = id.slice(0, queryAt);
      if (!vendoredGluePath.test(path)) {
        throw new Error(`?${AVOGADRO3D_GLUE_MODULE_QUERY} applies only to the vendored Avogadro 3D glue, not ${path}.`);
      }
      return { code: wrapAvogadro3dGlue(code), map: null };
    }
  };
}
