// @vitest-environment jsdom
// palette-value-applies-to-other-tab: a palette value carries the document it was set for across every transport
// to the main window, so the main window can drop it when another document is active by the time it arrives.
// Commands that name no document (tools, menus, shortcuts, older callers) travel exactly as before.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { moleculeStructureBondLengthCommandId, textCustomColorCommandId } from "../commands";

const native = vi.hoisted(() => ({ invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>) => undefined) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
const tauriEventBus = vi.hoisted(() => {
  const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();
  return {
    listeners,
    emit: vi.fn(async (eventName: string, payload: unknown) => {
      for (const listener of listeners.get(eventName) ?? []) listener({ payload });
    }),
    listen: vi.fn(async (eventName: string, listener: (event: { payload: unknown }) => void) => {
      const eventListeners = listeners.get(eventName) ?? new Set();
      eventListeners.add(listener);
      listeners.set(eventName, eventListeners);
      return () => { eventListeners.delete(listener); };
    })
  };
});
vi.mock("@tauri-apps/api/event", () => ({ emit: tauriEventBus.emit, listen: tauriEventBus.listen }));

import {
  createToolsetCommandPayload, isToolsetCommandForOtherDocument, listenForPaletteCommandCancels, listenForPaletteCommandCommits,
  listenForPaletteCommandPreviews, listenForToolsetCommands, PALETTE_COMMAND_CANCEL_EVENT, PALETTE_COMMAND_COMMIT_EVENT,
  PALETTE_COMMAND_PREVIEW_EVENT, sendPaletteCommand, sendPaletteCommandCancel, sendPaletteCommandCommit, sendPaletteCommandPreview
} from "./index";

const bondLength = moleculeStructureBondLengthCommandId(40);

afterEach(() => {
  const tauriGlobal = globalThis as typeof globalThis & { __TAURI__?: unknown };
  delete tauriGlobal.__TAURI__;
  tauriEventBus.listeners.clear();
  vi.clearAllMocks();
});

describe("a palette value names the document it was set for", () => {
  it("is stale only when it names a document other than the active one", () => {
    expect(isToolsetCommandForOtherDocument("doc-A", "doc-B")).toBe(true);
    expect(isToolsetCommandForOtherDocument("doc-A", "doc-A")).toBe(false);
    expect(isToolsetCommandForOtherDocument(undefined, "doc-B"), "a keyless command always runs").toBe(false);
    expect(createToolsetCommandPayload("tool.bond")).toEqual({ commandId: "tool.bond" });
    expect(Object.keys(createToolsetCommandPayload("tool.bond")), "no empty key on a keyless payload").toEqual(["commandId"]);
    expect(createToolsetCommandPayload(bondLength, "doc-A")).toEqual({ commandId: bondLength, documentKey: "doc-A" });
  });

  it("passes the document through the Rust route, for a settling commit and an ordinary command", async () => {
    (globalThis as typeof globalThis & { __TAURI__?: unknown }).__TAURI__ = {};
    await sendPaletteCommandCommit(bondLength, { settleBeforeForward: true, documentKey: "doc-A" });
    await sendPaletteCommand(textCustomColorCommandId("#123456"), { preserveInputFocus: true, documentKey: "doc-A" });
    await sendPaletteCommand("tool.bond");
    expect(native.invoke.mock.calls).toEqual([
      ["route_toolset_command", { commandId: bondLength, commit: true, documentKey: "doc-A" }],
      ["route_toolset_command", { commandId: textCustomColorCommandId("#123456"), preserveInputFocus: true, documentKey: "doc-A" }],
      ["route_toolset_command", { commandId: "tool.bond" }]
    ]);
  });

  it("passes the document on the event-bus commit, and delivers it to the main window's listener", async () => {
    (globalThis as typeof globalThis & { __TAURI__?: unknown }).__TAURI__ = {};
    const received: unknown[][] = [];
    const unlisten = await listenForPaletteCommandCommits((...args) => { received.push(args); });
    await sendPaletteCommandCommit(bondLength, { documentKey: "doc-A" });
    await sendPaletteCommandCommit(bondLength);
    unlisten();
    expect(tauriEventBus.emit.mock.calls).toEqual([
      [PALETTE_COMMAND_COMMIT_EVENT, { commandId: bondLength, documentKey: "doc-A" }],
      [PALETTE_COMMAND_COMMIT_EVENT, { commandId: bondLength }]
    ]);
    // This single test window hears both the DOM copy and the event bus.
    expect(received).toEqual([[bondLength, "doc-A"], [bondLength, "doc-A"], [bondLength], [bondLength]]);
  });

  // A preview and a cancel name their document as a commit does, so a late one is dropped by the main window too.
  it.each([
    ["preview", PALETTE_COMMAND_PREVIEW_EVENT, sendPaletteCommandPreview, listenForPaletteCommandPreviews, bondLength],
    ["cancel", PALETTE_COMMAND_CANCEL_EVENT, sendPaletteCommandCancel, listenForPaletteCommandCancels, "palette.preview.cancel"]
  ] as const)("passes the document on a %s, over the DOM and the event bus, and none when it names none", async (
    _kind, eventName, send, listen, commandId
  ) => {
    (globalThis as typeof globalThis & { __TAURI__?: unknown }).__TAURI__ = {};
    const received: unknown[][] = [];
    const unlisten = await listen((...args) => { received.push(args); });
    await send(commandId, { documentKey: "doc-A" });
    await send(commandId);
    unlisten();
    expect(tauriEventBus.emit.mock.calls).toEqual([
      [eventName, { commandId, documentKey: "doc-A" }],
      [eventName, { commandId }]
    ]);
    // This single test window hears both the DOM copy and the event bus.
    expect(received).toEqual([[commandId, "doc-A"], [commandId, "doc-A"], [commandId], [commandId]]);
  });

  it("hands the main window the document Rust dispatched with a native command, and none for a keyless one", async () => {
    const received: unknown[][] = [];
    const unlisten = await listenForToolsetCommands((...args) => { received.push(args); });
    // As Rust `dispatch_dom_command_event` delivers it (ToolsetCommandPayload, camelCase, documentKey omitted if none).
    window.dispatchEvent(new CustomEvent("chemdraft:native-command", { detail: { commandId: bondLength, documentKey: "doc-A" } }));
    window.dispatchEvent(new CustomEvent("chemdraft:native-command", { detail: { commandId: "tool.bond" } }));
    window.dispatchEvent(new CustomEvent("chemdraft:native-command", { detail: { commandId: "tool.bond", documentKey: 7 } }));
    unlisten();
    expect(received).toEqual([[bondLength, "doc-A"], ["tool.bond"], ["tool.bond"]]);
  });

  it("is forwarded by Rust route_toolset_command on both of its deliveries to the main window", () => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/src/lib.rs"), "utf8");
    const route = source.split("fn route_toolset_command(")[1]!.split("// On Windows the clipboard")[0]!;
    expect(route).toContain("document_key: Option<String>,");
    const commit = route.split("if commit.unwrap_or(false) {\n        let main")[1]!.split("\"chemdraft://palette-command-commit\"")[0]!;
    expect(commit.replace(/\s+/g, " ")).toContain("command_id: command_id.to_string(), document_key, }");
    expect(route).toContain("emit_document_command_to_main(&app, command_id, document_key)?;");
    const payload = source.split("struct ToolsetCommandPayload {")[1]!.split("}")[0]!;
    expect(payload).toContain("#[serde(skip_serializing_if = \"Option::is_none\")]\n    document_key: Option<String>,");
  });
});
