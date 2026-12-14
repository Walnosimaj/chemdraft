import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { INSTALL_CHANGED, INSTALL_CHANGED_MESSAGE, TauriExternalToolsEngine } from "./externalToolsEngine";

describe("TauriExternalToolsEngine", () => {
  it("uses Rust command and camelCase argument names, including an install Channel", async () => {
    const invoke = vi.fn(async <T>(command: string, args?: Record<string, unknown>) => {
      if (command === "external_tool_install") (args!.onProgress as { onmessage(value: unknown): void }).onmessage({ phase: "downloading", message: "Downloading", bytesDone: 1 });
      return {} as T;
    });
    let channel: { onmessage(value: unknown): void } | undefined;
    const engine = new TauriExternalToolsEngine(invoke as ConstructorParameters<typeof TauriExternalToolsEngine>[0], () => (channel = { onmessage: () => undefined }));
    const progress = vi.fn();
    await engine.install("claude", progress);
    expect(invoke).toHaveBeenCalledWith("external_tool_install", { tool: "claude", onProgress: channel });
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ phase: "downloading" }));
    await engine.runPoll({ runId: "run", cursor: 2, maxLines: 3, waitMs: 4 });
    expect(invoke).toHaveBeenLastCalledWith("external_tool_run_poll", { runId: "run", cursor: 2, maxLines: 3, waitMs: 4 });
    await engine.runStart({ tool: "codex", pluginId: "plugin", conversationId: "conversation", prompt: "p", systemPrompt: "s", mcpSessionId: "" });
    expect(invoke).toHaveBeenLastCalledWith("external_tool_run_start", { request: expect.objectContaining({ pluginId: "plugin" }) });
    await engine.consentRevoke("claude", "plugin");
    expect(invoke).toHaveBeenLastCalledWith("external_tool_consent_revoke", { tool: "claude", pluginId: "plugin" });
    await engine.consentClearPlugin("plugin");
    expect(invoke).toHaveBeenLastCalledWith("external_tool_consent_clear_plugin", { pluginId: "plugin" });
    await engine.consentSet("claude", "plugin", "installed:a", true);
    expect(invoke).toHaveBeenLastCalledWith("external_tool_consent_set", { tool: "claude", pluginId: "plugin", installId: "installed:a", granted: true });
  });
  it("reports a decision refused for a changed install with its own code, and passes other failures on", async () => {
    const invoke = vi.fn().mockRejectedValueOnce(INSTALL_CHANGED_MESSAGE).mockRejectedValueOnce("Consent file exceeds 1 MiB.");
    const engine = new TauriExternalToolsEngine(invoke as ConstructorParameters<typeof TauriExternalToolsEngine>[0]);
    await expect(engine.consentSet("claude", "plugin", "installed:a", true)).rejects.toMatchObject({ code: INSTALL_CHANGED, message: INSTALL_CHANGED_MESSAGE });
    await expect(engine.consentSet("claude", "plugin", "installed:a", true)).rejects.toBe("Consent file exceeds 1 MiB.");
  });
  it("matches the native install-changed message verbatim", () => {
    const rust = readFileSync(new URL("../../src-tauri/src/external_tools/mod.rs", import.meta.url), "utf8");
    expect(rust).toContain(`const INSTALL_CHANGED: &str = ${JSON.stringify(INSTALL_CHANGED_MESSAGE)};`);
  });
});
