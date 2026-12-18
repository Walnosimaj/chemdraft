import { afterEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

vi.mock("node:child_process", () => ({ spawnSync: vi.fn(() => ({ status: 0 })) }));
vi.mock("node:fs", () => ({ existsSync: vi.fn(() => false), readFileSync: vi.fn(() => "  test-only-key\n") }));
const identity = vi.hoisted(() => ({ branch: "release/test" }));
vi.mock("./worktree-identity.mjs", async (importOriginal) => ({
  ...await importOriginal<typeof import("./worktree-identity.mjs")>(),
  worktreeIdentity: () => ({ branch: identity.branch, label: `checkout [${identity.branch}]`, devBundleId: "org.chemdraft.desktop.dev" })
}));

afterEach(() => {
  identity.branch = "release/test";
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.resetModules();
});

async function build(platform = "win32", stable = true, hostArch?: string) {
  return launch(["--package-build", "--bundles", "nsis"], platform, stable, hostArch);
}

// Runs the wrapper as `node desktop-tauri.mjs ...cli` and returns the Tauri CLI's args and env.
async function launch(cli: string[], platform = "win32", stable = true, hostArch?: string) {
  vi.spyOn(process, "platform", "get").mockReturnValue(platform as NodeJS.Platform);
  if (hostArch) vi.spyOn(process, "arch", "get").mockReturnValue(hostArch as NodeJS.Architecture);
  vi.spyOn(process, "argv", "get").mockReturnValue(["node", "desktop-tauri.mjs", ...cli]);
  vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("test exit"); });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("CHEMDRAFT_STABLE_BUILD", stable ? "1" : undefined);
  await expect(import("./desktop-tauri.mjs")).rejects.toThrow("test exit");
  const call = vi.mocked(spawnSync).mock.calls.at(-1)!;
  return { args: call[1] as string[], env: call[2]!.env! };
}

describe("desktop updater signing", () => {
  it("explicitly disables build-time signatures even with an env key or a key on disk", async () => {
    vi.stubEnv("CHEMDRAFT_SKIP_UPDATER_SIGNING", "1");
    vi.stubEnv("TAURI_SIGNING_PRIVATE_KEY", "test-only-env-key");
    vi.mocked(existsSync).mockReturnValue(true);
    const { args, env } = await build();
    expect(args).toContain(JSON.stringify({ bundle: { createUpdaterArtifacts: false } }));
    expect(readFileSync).not.toHaveBeenCalled();
    expect(env.CHEMDRAFT_WORKTREE_LABEL).toBe("");
  });

  it("keeps the VM default: reads and trims the local key and enables updater artifacts", async () => {
    vi.stubEnv("CHEMDRAFT_SKIP_UPDATER_SIGNING", undefined);
    vi.stubEnv("TAURI_SIGNING_PRIVATE_KEY", undefined);
    vi.stubEnv("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", undefined);
    vi.mocked(existsSync).mockReturnValue(true);
    const { args, env } = await build();
    expect(args).toContain(JSON.stringify({ bundle: { createUpdaterArtifacts: true } }));
    expect(env.TAURI_SIGNING_PRIVATE_KEY).toBe("test-only-key");
    expect(env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD).toBe("");
  });

  it("keeps env keys preferred and treats only 1 as the opt-out", async () => {
    vi.stubEnv("CHEMDRAFT_SKIP_UPDATER_SIGNING", "0");
    vi.stubEnv("TAURI_SIGNING_PRIVATE_KEY", "test-only-env-key");
    const { args, env } = await build();
    expect(args).toContain(JSON.stringify({ bundle: { createUpdaterArtifacts: true } }));
    expect(env.TAURI_SIGNING_PRIVATE_KEY).toBe("test-only-env-key");
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it("keeps a stable Windows build without a key buildable", async () => {
    vi.stubEnv("CHEMDRAFT_SKIP_UPDATER_SIGNING", undefined);
    vi.stubEnv("TAURI_SIGNING_PRIVATE_KEY", undefined);
    vi.mocked(existsSync).mockReturnValue(false);
    const { args } = await build();
    expect(args).not.toContain("--config");
  });

  it("does not change the macOS package build path", async () => {
    vi.stubEnv("CHEMDRAFT_SKIP_UPDATER_SIGNING", "1");
    const { args } = await build("darwin", true, "arm64");
    expect(args).toContain("pnpm prepare:sparkle && pnpm sign:opsin-runtime && PATH=\"$HOME/.cargo/bin:$PATH\" tauri \"$@\"");
    expect(args).not.toContain("--config");
  });

  it("selects the Intel plist for a host-native Intel macOS package build", async () => {
    const { args } = await build("darwin", true, "x64");
    expect(args).toContain("--config");
    expect(args[args.indexOf("--config") + 1]).toMatch(/tauri\.intel\.conf\.json$/);
    expect(args).not.toContain("--target");
  });
});

describe("Linux updater artifacts", () => {
  const optOut = JSON.stringify({ bundle: { createUpdaterArtifacts: false } });

  it("is a pure decision: only a Linux `build` turns bundle-time updater artifacts off", async () => {
    const { linuxUpdaterArtifactsArgs } = await import("./desktop-tauri.mjs");
    expect(linuxUpdaterArtifactsArgs("linux", "build")).toEqual(["--config", optOut]);
    for (const [platform, command] of [["linux", "dev"], ["linux", "bundle"], ["linux", undefined], ["win32", "build"], ["darwin", "build"]]) {
      expect(linuxUpdaterArtifactsArgs(platform, command)).toEqual([]);
    }
  });

  // CI repacks the AppImage after Tauri writes it, so a Tauri signature would be stale. Even with a
  // key in the environment or on disk, a Linux build never asks Tauri to sign.
  it.each([[true, "1"], [true, undefined], [false, undefined]])(
    "turns them off for a Linux package build (stable %s, CHEMDRAFT_SKIP_UPDATER_SIGNING %s) and never reads a key",
    async (stable, skip) => {
      vi.stubEnv("CHEMDRAFT_SKIP_UPDATER_SIGNING", skip);
      vi.stubEnv("TAURI_SIGNING_PRIVATE_KEY", "test-only-env-key");
      // A key on disk is only looked for on Windows; a branch build would read configs through the mock.
      vi.mocked(existsSync).mockImplementation((path) => stable && String(path).endsWith("chemdraft-updater.key"));
      const { args } = await launch(["--package-build", "--bundles", "deb,appimage"], "linux", stable);
      expect(args).toContain(optOut);
      expect(args).not.toContain(JSON.stringify({ bundle: { createUpdaterArtifacts: true } }));
      expect(args.slice(-2)).toEqual(["--bundles", "deb,appimage"]);
      expect(readFileSync).not.toHaveBeenCalled();
    }
  );

  it("keeps a test-feed --config passed by CI after its own", async () => {
    const { args } = await launch(["--package-build", "--bundles", "deb,appimage", "--config", "/tmp/updater-test-feed.conf.json"], "linux", true);
    expect(args.indexOf(optOut)).toBeLessThan(args.indexOf("/tmp/updater-test-feed.conf.json"));
  });

  it("leaves the Windows build unchanged", async () => {
    vi.stubEnv("CHEMDRAFT_SKIP_UPDATER_SIGNING", undefined);
    vi.stubEnv("TAURI_SIGNING_PRIVATE_KEY", undefined);
    vi.mocked(existsSync).mockReturnValue(false);
    const { args } = await build("win32", true);
    expect(args).not.toContain(optOut);
  });
});

describe("branch build identity", () => {
  it.each(["win32", "linux"])("uses the shared dev id and keeps the worktree label on %s", async (platform) => {
    vi.mocked(existsSync).mockReturnValue(false);
    const { args, env } = await build(platform, false);
    const config = JSON.parse(args[args.indexOf("--config") + 1]);
    expect(config.identifier).toBe("org.chemdraft.desktop.dev");
    expect(config.productName).toBe("ChemDraft (dev)");
    expect(env.CHEMDRAFT_WORKTREE_LABEL).toBe("checkout [release/test]");
  });
});

describe("Windows App Paths registration", () => {
  it("is compiled into a stable Windows installer", async () => {
    vi.stubEnv("CHEMDRAFT_REGISTER_APP_PATHS", undefined);
    const { env } = await build("win32", true);
    expect(env.CHEMDRAFT_REGISTER_APP_PATHS).toBe("1");
  });

  it("is compiled into a stable Windows installer built from main", async () => {
    identity.branch = "main";
    vi.stubEnv("CHEMDRAFT_REGISTER_APP_PATHS", undefined);
    const { env } = await build("win32", false);
    expect(env.CHEMDRAFT_REGISTER_APP_PATHS).toBe("1");
  });

  // The names of the child env's App Paths variables, whatever their case.
  const appPathsNames = (env: NodeJS.ProcessEnv) =>
    Object.keys(env).filter((name) => name.toUpperCase() === "CHEMDRAFT_REGISTER_APP_PATHS");

  it("is left out of a branch Windows installer, even when the variable is inherited", async () => {
    vi.stubEnv("CHEMDRAFT_REGISTER_APP_PATHS", "1");
    const { env } = await build("win32", false);
    expect(env).not.toHaveProperty("CHEMDRAFT_REGISTER_APP_PATHS");
    expect(appPathsNames(env)).toEqual([]);
  });

  // Windows looks environment names up case-insensitively, so makensis would see any of these.
  it.each(["chemdraft_register_app_paths", "ChemDraft_Register_App_Paths", "CHEMDRAFT_register_APP_PATHS"])(
    "removes an inherited %s from a branch Windows build", async (name) => {
      vi.stubEnv(name, "1");
      const { env } = await build("win32", false);
      expect(appPathsNames(env)).toEqual([]);
    }
  );

  it("replaces an inherited lowercase copy with the one flag in a stable Windows build", async () => {
    vi.stubEnv("chemdraft_register_app_paths", "0");
    const { env } = await build("win32", true);
    expect(appPathsNames(env)).toEqual(["CHEMDRAFT_REGISTER_APP_PATHS"]);
    expect(env.CHEMDRAFT_REGISTER_APP_PATHS).toBe("1");
  });

  // Only a positively identified stable package build registers App Paths. A `bundle` of a branch
  // `build --no-bundle` with the dev config, or any other command, is not one.
  const devConfig = JSON.stringify({ identifier: "org.chemdraft.desktop.dev", productName: "ChemDraft (dev)" });
  it.each([
    ["bundle", ["bundle", "--bundles", "nsis", "--config", devConfig]],
    ["dev", ["dev", "--config", devConfig]],
    ["build --no-bundle", ["build", "--no-bundle", "--config", devConfig]],
    ["no subcommand", []],
  ])("is left out of `tauri %s` on a branch", async (_label, cli) => {
    vi.stubEnv("CHEMDRAFT_REGISTER_APP_PATHS", "1");
    vi.stubEnv("chemdraft_register_app_paths", "1");
    const { env } = await launch(cli, "win32", false);
    expect(appPathsNames(env)).toEqual([]);
  });

  it("is left out of a bare `tauri build --bundles nsis` on main (no --package-build)", async () => {
    identity.branch = "main";
    vi.stubEnv("CHEMDRAFT_REGISTER_APP_PATHS", "1");
    const { env } = await launch(["build", "--bundles", "nsis"], "win32", false);
    expect(appPathsNames(env)).toEqual([]);
  });

  it("is left out of a bare `tauri build --bundles nsis` on a branch with CHEMDRAFT_STABLE_BUILD=1", async () => {
    vi.stubEnv("CHEMDRAFT_REGISTER_APP_PATHS", "1");
    const { env } = await launch(["build", "--bundles", "nsis"], "win32", true);
    expect(appPathsNames(env)).toEqual([]);
  });

  it.each(["main", "release/test"])("is left out of `tauri bundle` on %s, with or without CHEMDRAFT_STABLE_BUILD=1", async (branch) => {
    identity.branch = branch;
    for (const stable of [false, true]) {
      vi.mocked(spawnSync).mockClear();
      vi.resetModules();
      vi.stubEnv("CHEMDRAFT_REGISTER_APP_PATHS", "1");
      const { env } = await launch(["bundle", "--bundles", "nsis", "--config", devConfig], "win32", stable);
      expect(appPathsNames(env)).toEqual([]);
    }
  });
});

describe("the Tauri CLI that signs updates", () => {
  it("is pinned to an exact version that writes the app version into updater signatures (2.11.5 or later)", async () => {
    // node:fs is mocked above; read the real manifest.
    const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
    const desktop = JSON.parse(fs.readFileSync(new URL("../apps/desktop/package.json", import.meta.url), "utf8")) as {
      devDependencies?: Record<string, string>;
    };
    const pin = desktop.devDependencies?.["@tauri-apps/cli"] ?? "";
    const exact = /^(\d+)\.(\d+)\.(\d+)$/.exec(pin);
    expect(exact, `@tauri-apps/cli must be an exact version, not "${pin}"`).not.toBeNull();
    const [major, minor, patch] = exact!.slice(1).map(Number);
    expect(major * 1_000_000 + minor * 1_000 + patch).toBeGreaterThanOrEqual(2_011_005);
  });
});
