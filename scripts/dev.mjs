#!/usr/bin/env node
// Cross-platform entry for `pnpm dev` (Tauri dev mode with Vite HMR).
//
// macOS keeps using `run-app --dev` unchanged: it also owns LaunchServices cleanup, stale-process
// reaping, and Sparkle staging, none of which exist elsewhere. Every other platform gets the parts of
// run-app that are not macOS-specific — the worktree label, the shared dev identifier (one dev
// app_data_dir and lock, separate from stable), a free dev-server port, and
// the local Engine 3D sidecar override — and then launches the Tauri CLI directly. pnpm runs package
// scripts through cmd.exe on Windows, which cannot execute the bash launcher or `${VAR:-default}`.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prependToPath, worktreeIdentity } from "./worktree-identity.mjs";

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const APP_DIR = join(ROOT_DIR, "apps", "desktop");
const DEV_HOST = "127.0.0.1";
const exe = process.platform === "win32" ? ".exe" : "";

if (process.platform === "darwin") {
  const result = spawnSync("bash", [join(ROOT_DIR, "run-app"), "--dev", ...process.argv.slice(2)], {
    cwd: ROOT_DIR,
    stdio: "inherit"
  });
  process.exit(result.status ?? 1);
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, DEV_HOST, () => server.close(() => resolve(true)));
  });
}

async function selectDevPort(start) {
  for (let candidate = start; candidate <= start + 20; candidate++) {
    if (await portIsFree(candidate)) {
      return candidate;
    }
    console.log(`Port ${candidate} is already in use; trying the next one.`);
  }
  console.error(`No free ChemDraft dev server port in ${start}-${start + 20}.`);
  process.exit(1);
}

function onPath(command) {
  const lookup = process.platform === "win32" ? "where" : "which";
  return spawnSync(lookup, [command], { stdio: "ignore" }).status === 0;
}

const env = { ...process.env };

// Windows keeps a running executable locked. Close only this checkout's debug app before Cargo
// rebuilds it; let the normal window-close handler flush the session, and never force termination.
// 8.3 short names, subst drives, and junctions are not resolved; such paths do not match, so nothing is closed.
if (process.platform === "win32") {
  const targetDir = env.CARGO_TARGET_DIR
    ? resolve(APP_DIR, "src-tauri", env.CARGO_TARGET_DIR)
    : join(APP_DIR, "src-tauri", "target");
  const cleanup = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
    $ErrorActionPreference = 'Stop'
    try {
      $targetExe = [IO.Path]::GetFullPath($env:CHEMDRAFT_DEV_EXECUTABLE)
      $runningApps = @(Get-Process -Name chemdraft -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -and [IO.Path]::GetFullPath($_.Path) -ieq $targetExe
      })
      foreach ($runningApp in $runningApps) {
        if ($runningApp.HasExited) { continue }
        Write-Host 'Closing the running ChemDraft app from this checkout before rebuilding.'
        [void]$runningApp.CloseMainWindow()
        if (-not $runningApp.WaitForExit(10000)) {
          [Console]::Error.WriteLine('ChemDraft did not close. Finish any open dialog, close the app, then run pnpm dev again.')
          exit 2
        }
      }
    } catch {
      [Console]::Error.WriteLine($_.Exception.Message)
      exit 1
    }
  `], {
    cwd: ROOT_DIR,
    env: { ...env, CHEMDRAFT_DEV_EXECUTABLE: join(targetDir, "debug", "chemdraft.exe") },
    stdio: "inherit",
    windowsHide: true
  });
  // Exit 2 specifically means a matching app remained running after the wait.
  if (!cleanup.error && cleanup.status === 2) process.exit(1);
  if (cleanup.error || cleanup.status !== 0) {
    console.warn("Could not check for a running ChemDraft app; continuing");
  }
}

if (!existsSync(join(ROOT_DIR, "node_modules")) || !existsSync(join(APP_DIR, "node_modules"))) {
  const install = spawnSync("pnpm", ["install"], { cwd: ROOT_DIR, stdio: "inherit", shell: true });
  if (install.status !== 0) process.exit(install.status ?? 1);
}

if (!onPath("cargo")) {
  const cargoBin = join(homedir(), ".cargo", "bin");
  if (existsSync(join(cargoBin, `cargo${exe}`))) {
    prependToPath(env, cargoBin);
  } else {
    console.error("ChemDraft launches through Tauri, but Rust/Cargo is not installed or not on PATH.");
    console.error("Install Rust from https://rustup.rs/, then run `pnpm dev` again.");
    process.exit(1);
  }
}

const identity = worktreeIdentity(ROOT_DIR);
env.CHEMDRAFT_WORKTREE_LABEL = identity.label;
env.CHEMDRAFT_DEV_BUNDLE_ID = identity.devBundleId;
const port = await selectDevPort(Number(env.CHEMDRAFT_DEV_PORT ?? 5173));
env.CHEMDRAFT_DEV_PORT = String(port);

console.log("");
console.log("============================================================");
console.log(`  ChemDraft  ▸  ${env.CHEMDRAFT_WORKTREE_LABEL}`);
console.log(`  worktree:  ${ROOT_DIR}`);
console.log(`  mode:      dev (Vite HMR) on ${DEV_HOST}:${port}`);
console.log(`  bundle id: ${env.CHEMDRAFT_DEV_BUNDLE_ID}`);
console.log("============================================================");
console.log("");

// All dev builds share app_data_dir and a lock, separate from stable; devUrl follows the chosen port.
// Passed as one argv element, so no shell quoting is involved on any platform.
const devConfig = JSON.stringify({
  identifier: env.CHEMDRAFT_DEV_BUNDLE_ID,
  build: { devUrl: `http://${DEV_HOST}:${port}` }
});
const tauriCli = join(APP_DIR, "node_modules", "@tauri-apps", "cli", "tauri.js");
const child = spawn(process.execPath, [tauriCli, "dev", "--config", devConfig, ...process.argv.slice(2)], {
  cwd: APP_DIR,
  env,
  stdio: "inherit"
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
