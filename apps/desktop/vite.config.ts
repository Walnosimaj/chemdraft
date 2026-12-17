import { execSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react-swc";
import { defineConfig, type Plugin } from "vite";
import { appDataRoot, STABLE_BUNDLE_ID } from "../../scripts/app-data-root.mjs";
import { labelFromEnv } from "../../scripts/worktree-identity.mjs";
import { workerChunksGuard, workerRuntimeChunks } from "../../tools/worker-chunks/workerChunks";
import { avogadro3dPinGuard, createEngine3dWorkerGuard } from "../../tools/engine3d-module/pinGuard";
import { avogadro3dGlueModule } from "./src/engine3dWasm/avogadro3dGlueModule";
import { buildAboutProvenance } from "./src/about/buildProvenance";

import {
  INSTALLED_PLUGIN_URL_PREFIX,
  INSTALLED_PLUGIN_WORKER_CSP,
  installedPluginContentType,
  resolveInstalledPluginAssetSegments
} from "./src/plugins/installedPluginAssetPath";

const { components, licenseTexts } = buildAboutProvenance();
// One guard for both halves of a build: the worker build checks the engine3d worker's wasm, glue
// and a handshake on them against the pins; the app build fails when no engine3d worker passed.
const engine3dWorkerGuard = createEngine3dWorkerGuard();

// fileURLToPath (not URL.pathname) so a checkout path containing spaces — e.g. a git worktree at
// ".../chemdraw-structure inspector" — decodes to a real filesystem path instead of a "%20" one
// that ENOENTs at build time.
const workspacePackage = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const optionalRealpath = (path: string): string | undefined => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};
const workspaceRoot = workspacePackage("../..");
const dependencyRoots = [
  optionalRealpath(workspacePackage("../../node_modules"))
].filter((path): path is string => path !== undefined && path !== workspaceRoot);
const gitStampCommandOptions = {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
  timeout: 750
} as const;

// Which worktree/branch this build came from. With several ChemDraft worktrees checked out at once
// (all building an app named "ChemDraft"), the on-screen stamp is the only thing telling them apart,
// so the worktree name goes FIRST. Prefer the label run-app exports (single source of truth), else
// derive it from git here so a bare `vite build`/`vite dev` still stamps it. See AGENTS.md.
// A DEFINED but empty label means a stable package build: no label, and no git fallback.
function worktreeLabel(): string {
  const fromEnv = labelFromEnv(process.env);
  if (fromEnv !== undefined) {
    return fromEnv;
  }
  try {
    const toplevel = execSync("git rev-parse --show-toplevel", gitStampCommandOptions).trim();
    const base = toplevel.split("/").pop() ?? "";
    let branch = "";
    try {
      branch = execSync("git rev-parse --abbrev-ref HEAD", gitStampCommandOptions).trim();
    } catch {
      // Detached HEAD or no branch — the directory name alone still disambiguates.
    }
    return branch && base ? `${base} [${branch}]` : base;
  } catch {
    return "";
  }
}

// Computed once per `vite build` / `vite dev` start, so the on-screen stamp always reflects
// the actual source that was bundled. Format: "<worktree [branch]> · YYYY-MM-DD HH:MM:SS <shortSha>[+dirty]".
function buildStamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const when =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  let sha = "nogit";
  let dirty = "";
  try {
    sha = execSync("git rev-parse --short HEAD", gitStampCommandOptions).trim();
    dirty = execSync("git status --porcelain", gitStampCommandOptions).trim().length > 0 ? "+dirty" : "";
  } catch {
    // Not a git checkout, git unavailable, or a damaged shared object store. Keep dev startup moving.
  }
  const label = worktreeLabel();
  return `${label ? `${label} · ` : ""}${when} ${sha}${dirty}`;
}

/**
 * Serve staged plugin packages in `tauri dev` (M36).
 *
 * In a *release* build the app's own `tauri://localhost` handler serves both the document and any staged
 * package (`src-tauri/src/installed_plugins.rs`). In **dev** it cannot: Tauri points the webview
 * straight at `devUrl`, so the document's origin is this Vite server and `tauri://` is never consulted.
 * Since a package must be same-origin with the document (report 0030), whichever server owns the
 * document must own `/installed-plugins/` too — so in dev, that is this middleware.
 *
 * It serves the same URL prefix from the corresponding app-data root and applies the shared path
 * refusal and CSP rules. Packaged Rust serving also recognizes the Windows worker-bootstrap query
 * and substitutes the bootstrap script; dev intentionally serves the requested asset directly, since
 * Vite's origin does not have the WebView2 main-script abort that requires that workaround.
 * Without this middleware, installs would work in the shipped app and mysteriously 404 under
 * `./run-app --dev`.
 */
function serveInstalledPluginsInDev(): Plugin {
  // Prefix, CSP, and path-refusal rules are shared with the packaged app. The Windows bootstrap query
  // substitution is intentionally specific to the packaged Rust handler; Vite's dev origin does not
  // need it.
  const urlPrefix = INSTALLED_PLUGIN_URL_PREFIX;
  const installedPluginWorkerCsp = INSTALLED_PLUGIN_WORKER_CSP;
  // Mirrors `installed_plugins::installed_plugins_root`: app_data_dir() for the identifier the
  // running app actually has. Under `pnpm dev` that is the shared dev identifier
  // `org.chemdraft.desktop.dev`, not the stable one from `tauri.conf.json`.
  const bundleId = process.env.CHEMDRAFT_DEV_BUNDLE_ID || STABLE_BUNDLE_ID;
  const root = join(appDataRoot(), bundleId, "installed-plugins");

  return {
    name: "chemdraft-serve-installed-plugins",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = (request.url ?? "").split("?")[0];
        if (!url.startsWith(urlPrefix)) {
          return next();
        }

        // Refusal logic is shared with the Rust handler's contract and unit-tested; see
        // `src/plugins/installedPluginAssetPath.ts`.
        const segments = resolveInstalledPluginAssetSegments(url);
        if (!segments) {
          response.statusCode = 403;
          response.end("Unsafe staged plugin path");
          return;
        }

        const file = join(root, ...segments);
        // Separator-agnostic containment (a `root + "/"` prefix test never matches on Windows).
        const inside = relative(root, file);
        if (!inside || inside.startsWith("..") || isAbsolute(inside) || !existsSync(file)) {
          response.statusCode = 404;
          response.end("Staged plugin asset not found");
          return;
        }

        response.setHeader("Content-Type", installedPluginContentType(file));
        response.setHeader("Cache-Control", "no-cache");
        response.setHeader("Content-Security-Policy", installedPluginWorkerCsp);
        response.end(readFileSync(file));
      });
    }
  };
}

export default defineConfig({
  // Explicit diagnostic build only; ordinary app inputs/output remain Vite's defaults.
  ...(process.env.CHEMDRAFT_WKPROFILE === "1" ? {
    build: {
      outDir: "dist/wkprofile",
      rollupOptions: {
        input: {
          app: workspacePackage("./index.html"),
          wkprofile: workspacePackage("./wkprofile.html")
        }
      }
    }
  } : {}),
  // SWC React plugin (replaces the Babel one): no 500KB code-generator deopt on the large
  // MainWindow.tsx, and much faster transforms in both dev HMR and production builds.
  // avogadro3dGlueModule: the Interactive 3D glue as an ES module, never evaluated from a string.
  // Here for dev (where these plugins also serve workers) and in `worker.plugins` for builds.
  plugins: [react(), serveInstalledPluginsInDev(), avogadro3dPinGuard(), avogadro3dGlueModule(), engine3dWorkerGuard.mainPlugin()],
  // ES-module workers are required now that a plugin's *execution* runs in a per-plugin Web Worker
  // (ADR-0029, M34): such workers may spawn a nested worker or use dynamic import() (mass analysis
  // does the latter for OpenChemLib), and both force code-splitting *inside* the worker bundle —
  // which Rollup rejects under the default "iife" worker format. Every worker is already instantiated
  // with { type: "module" }, so "es" is the correct and compatible output format. Do not remove: the
  // packaged-plugin pipeline (M35/M36) depends on module workers too.
  worker: {
    format: "es",
    rollupOptions: {
      output: {
        // Static imports install listeners during module evaluation (no WebKit TLA message loss).
        // Keep their shared bindings out of the entry so lazy chunks cannot import it back.
        manualChunks: workerRuntimeChunks(),
        onlyExplicitManualChunks: true
      }
    },
    plugins: () => [workerChunksGuard(), engine3dWorkerGuard.workerPlugin(), avogadro3dGlueModule()]
  },
  define: {
    __ABOUT_PROVENANCE__: JSON.stringify({ components, licenseTexts }),
    "import.meta.env.CHEMDRAFT_WKPROFILE": JSON.stringify(process.env.CHEMDRAFT_WKPROFILE === "1" ? "1" : ""),
    __BUILD_STAMP__: JSON.stringify(buildStamp()),
    __WORKTREE_LABEL__: JSON.stringify(worktreeLabel())
  },
  resolve: {
    alias: {
      "@chemdraft/chem-core": workspacePackage("../../packages/chem-core/src/index.ts"),
      // chem-core's declared dependency, exact subpath only (the table imports nothing).
      "@chemdraft/template-library/abbreviations": workspacePackage("../../packages/template-library/src/abbreviations.ts"),
      "@chemdraft/art-engine": workspacePackage("../../packages/art-engine/src/index.ts"),
      "@chemdraft/ocl-adapter": workspacePackage("../../packages/ocl-adapter/src/index.ts"),
      "@chemdraft/chemistry-adapter": workspacePackage("../../packages/chemistry-adapter/src/index.ts"),
      "@chemdraft/cdx-compat": workspacePackage("../../packages/cdx-compat/src/index.ts"),
      "@chemdraft/clipboard-adapter": workspacePackage("../../packages/clipboard-adapter/src/index.ts"),
      "@chemdraft/engine3d-api": workspacePackage("../../packages/engine3d-api/src/index.ts"),
      "@chemdraft/export-engine/pdf": workspacePackage("../../packages/export-engine/src/pdf.ts"),
      "@chemdraft/export-engine": workspacePackage("../../packages/export-engine/src/index.ts"),
      "@chemdraft/layout-engine": workspacePackage("../../packages/layout-engine/src/index.ts"),
      "@chemdraft/document-workflow-core": workspacePackage("../../packages/document-workflow-core/src/index.ts"),
      // plugin-api/plugin-host now publish `exports` pointing at `dist` (ADR-0031). These aliases keep
      // the desktop build resolving them to `src` — as vitest and tsconfig `paths` already do — so the
      // tauri build never depends on a prior `pnpm --filter ... build` having run. Do not remove.
      "@chemdraft/plugin-api": workspacePackage("../../packages/plugin-api/src/index.ts"),
      "@chemdraft/plugin-host": workspacePackage("../../packages/plugin-host/src/index.ts"),
      "@chemdraft/style-compat": workspacePackage("../../packages/style-compat/src/index.ts"),
      "@chemdraft/toolset-registry": workspacePackage("../../packages/toolset-registry/src/index.ts"),
      "@chemdraft/shortcut-engine": workspacePackage("../../packages/shortcut-engine/src/index.ts"),
      "@chemdraft/viewport-engine": workspacePackage("../../packages/viewport-engine/src/index.ts")
    }
  },
  server: {
    // The dev launcher (run-app on macOS, scripts/dev.mjs elsewhere) picks a free port and exports
    // it; read it here rather than via `--port ${VAR:-5173}`, which cmd.exe cannot expand.
    port: Number(process.env.CHEMDRAFT_DEV_PORT || 5173),
    // The frontend never imports from src-tauri, and its target/ holds cargo output. Watching it is
    // wasted work everywhere and fatal on Windows: cargo holds .dll files locked while writing, and
    // the watcher's EBUSY on one of them kills the dev server mid-build (Tauri's documented setting).
    watch: {
      ignored: ["**/src-tauri/**"]
    },
    fs: {
      allow: [
        workspaceRoot,
        ...dependencyRoots
      ]
    }
  }
});
