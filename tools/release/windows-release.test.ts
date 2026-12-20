import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyUpdaterSignatureVersion } from "./updater-signature.mjs";

const workflow = readFileSync(new URL("../../.github/workflows/windows-release.yml", import.meta.url), "utf8");
const hasPowerShell = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"]).status === 0;
// A cold pwsh start on CI runners can exceed Vitest's 5 s default.
const pwshTestTimeoutMs = 30_000;

// Execute the workflow's actual scripts, with only the Windows certificate/file APIs mocked.
function stepScript(name: string) {
  const step = workflow.split(`      - name: ${name}\n`)[1]?.split(/\n      - /)[0];
  const script = step?.split("        run: |\n")[1];
  if (!script) throw new Error(`Missing workflow script: ${name}`);
  return script.split("\n").map((line) => line.replace(/^          /, "")).join("\n");
}

function run(script: string, env: Record<string, string>, cwd?: string) {
  return spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'\n${script}`], {
    encoding: "utf8",
    cwd,
    env: { ...process.env, ...env }
  });
}

function stepBody(name: string) {
  const step = workflow.split(`      - name: ${name}\n`)[1]?.split(/\n      - /)[0];
  if (!step) throw new Error(`Missing workflow step: ${name}`);
  return step;
}

function tauriCli(): string | undefined {
  try {
    return createRequire(new URL("../../apps/desktop/package.json", import.meta.url)).resolve("@tauri-apps/cli/tauri.js");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") throw error;
    return undefined;
  }
}

describe("Windows updater signatures carry the release version", () => {
  it("signs each updater installer with --app-version from the bundle's version, routed through env", () => {
    const sign = stepBody("Sign final installers for the Tauri updater");
    expect(sign).toContain("VERSION: ${{ steps.bundle.outputs.version }}");
    expect(sign).toContain("node apps/desktop/node_modules/@tauri-apps/cli/tauri.js signer sign --password '' $installer --app-version $env:VERSION");
    expect(sign).toContain("if ($env:VERSION -notmatch '^\\d+\\.\\d+\\.\\d+$') { throw");
    expect(sign.indexOf("-notmatch")).toBeLessThan(sign.indexOf("signer sign"));
    const verify = stepBody("Verify updater signatures and generate latest.json and latest-allusers.json");
    expect(verify).toContain("VERSION: ${{ steps.bundle.outputs.version }}");
    expect(verify).toContain("pnpm exec tsx tools/release/verify-windows-updater.ts $installer --version $env:VERSION");
    for (const body of [sign, verify]) expect(body.split("        run: |\n")[1]).not.toContain("${{");
  });

  it("turns on requireSignedVersion for the Windows updater, which the all-users overlay inherits", () => {
    const config = (name: string) =>
      JSON.parse(readFileSync(new URL(`../../apps/desktop/src-tauri/${name}`, import.meta.url), "utf8")) as {
        plugins?: { updater?: Record<string, unknown> };
      };
    expect(config("tauri.windows.conf.json").plugins?.updater?.requireSignedVersion).toBe(true);
    expect(config("tauri.linux.conf.json").plugins?.updater?.requireSignedVersion).toBe(true);
    // The all-users overlay is merged over tauri.windows.conf.json; it must not turn the flag off.
    expect(config("tauri.allusers.conf.json").plugins?.updater?.requireSignedVersion).not.toBe(false);
  });
});

describe.skipIf(!hasPowerShell)("Windows release signing gates (requires installed pwsh)", () => {
  it("signs through PowerShell with the real Tauri CLI, bound to the version, and refuses no version", (context) => {
    const cli = tauriCli();
    if (!cli) {
      context.skip("Tauri CLI is not installed/resolvable from the desktop package.");
      return;
    }
    const root = mkdtempSync(join(tmpdir(), "chemdraft-windows-sign-"));
    try {
      const key = join(root, "test.key");
      // An ephemeral, empty-password key, as the production key has. Its output stays captured.
      expect(spawnSync(process.execPath, [cli, "signer", "generate", "--ci", "--password", "", "--write-keys", key]).status).toBe(0);
      mkdirSync(join(root, "release-assets"));
      const installers = [
        { Installer: "ChemDraft_1.2.3_x64-setup.exe", Feed: "latest.json" },
        { Installer: "ChemDraft_1.2.3_x64-allusers-setup.exe", Feed: "latest-allusers.json" },
        { Installer: "ChemDraft_1.2.3_x64-allusers-offline-setup.exe", Feed: "" }
      ];
      for (const { Installer } of installers) writeFileSync(join(root, "release-assets", Installer), `${Installer} bytes`);
      // `node <checkout path to tauri.js> …` runs the resolved CLI with the step's own arguments.
      const script = `function node { $rest = @($args | Select-Object -Skip 1); & $env:TEST_NODE $env:TEST_CLI @rest }
${stepScript("Sign final installers for the Tauri updater")}`;
      const env = {
        TAURI_SIGNING_PRIVATE_KEY: `${readFileSync(key, "utf8").trim()}\n`,
        INSTALLERS: JSON.stringify(installers),
        TEST_NODE: process.execPath,
        TEST_CLI: cli
      };
      const missing = run(script, { ...env, VERSION: "" }, root);
      expect(missing.status).not.toBe(0);
      expect(missing.stderr).toContain("No release version to sign the installers for");
      const result = run(script, { ...env, VERSION: "1.2.3" }, root);
      expect(result.status, result.stderr).toBe(0);
      const pubkey = readFileSync(`${key}.pub`, "utf8");
      for (const { Installer, Feed } of installers) {
        const file = join(root, "release-assets", Installer);
        if (!Feed) {
          expect(() => readFileSync(`${file}.sig`)).toThrow();
          continue;
        }
        expect(verifyUpdaterSignatureVersion(readFileSync(file), readFileSync(`${file}.sig`, "utf8"), pubkey, "1.2.3")).toBe("1.2.3");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, pwshTestTimeoutMs);

  it.each([
    ["Valid", "CN=SignPath Foundation", "SignPath Foundation", true],
    ["Valid", "CN=Unexpected Publisher", "SignPath Foundation", false],
    ["Valid", "CN=SignPath Foundation", "", false],
    ["Valid", "CN=SignPath Foundation", "   ", false],
    ["NotSigned", "CN=SignPath Foundation", "SignPath Foundation", false]
  ] as const)("checks status %s and subject %s against '%s'", (status, subject, expected, accepted) => {
    const root = mkdtempSync(join(tmpdir(), "chemdraft-signing-gate-"));
    const output = join(root, "output");
    try {
      const result = run(`
function Get-ChildItem { [PSCustomObject]@{ Name = 'test.exe'; FullName = 'test.exe' } }
function Get-AuthenticodeSignature {
  [PSCustomObject]@{ Status = $env:TEST_STATUS; SignerCertificate = [PSCustomObject]@{ Subject = $env:TEST_SUBJECT } }
}
function Copy-Item { }
${stepScript("Verify Authenticode and replace unsigned installers")}`, {
        TEST_STATUS: status,
        TEST_SUBJECT: subject,
        EXPECTED_AUTHENTICODE_SUBJECT: expected,
        INSTALLERS: JSON.stringify([{ Installer: "test.exe", Feed: "latest.json" }]),
        GITHUB_OUTPUT: output
      });
      expect(result.status === 0, result.stderr).toBe(accepted);
      if (accepted) expect(readFileSync(output, "utf8")).toContain("signed=true");
      if (!expected.trim()) expect(result.stderr).toContain("EXPECTED_AUTHENTICODE_SUBJECT repository variable is required");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, pwshTestTimeoutMs);

  it.each([
    ["true", "true", "false", true, false],
    ["false", "true", "false", false, false],
    ["true", "false", "false", false, false],
    ["false", "false", "false", false, false],
    ["", "", "false", false, false],
    ["false", "true", "true", true, true],
    ["true", "false", "true", true, true],
    ["false", "false", "true", true, true]
  ] as const)("gates upload with Authenticode=%s updater=%s override=%s", (authenticode, updater, override, accepted, warned) => {
    const result = run(stepScript("Require verified signatures before release upload"), {
      AUTHENTICODE_SIGNED: authenticode,
      UPDATER_SIGNED: updater,
      ALLOW_UNSIGNED_UPLOAD: override
    });
    expect(result.status === 0, result.stderr).toBe(accepted);
    expect(result.stdout.includes("::warning::UNSIGNED RELEASE UPLOAD OVERRIDE")).toBe(warned);
  }, pwshTestTimeoutMs);
});
