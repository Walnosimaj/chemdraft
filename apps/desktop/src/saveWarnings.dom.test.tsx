// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { parseDocument, type ChemDraftDocument } from "@chemdraft/chem-core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { createNativeSavePayload, createPhase4Document } from "./documentWorkflow";
import { saveKeybindingSettings } from "./keybindingSettings";
import { tableInsertCommandId } from "./tableCommands";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { buildDocumentSessionEnvelope } from "./documentSession";
import type { QuitFlushPhase } from "./window-manager";
import { invalidCarbonDocument, invalidCarbonWarning } from "../../../packages/document-workflow-core/test/invalidStructureFixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const native = vi.hoisted(() => ({
  desktop: false,
  session: undefined as unknown,
  flush: undefined as ((phase: QuitFlushPhase, requestId: number) => Promise<void>) | undefined,
  quit: vi.fn(),
  loadSession: vi.fn<() => Promise<unknown>>(),
  saveSession: vi.fn<(value: unknown) => Promise<void>>(),
  save: vi.fn<() => Promise<string | null>>(),
  write: vi.fn<() => Promise<void>>()
}));
vi.mock("./window-manager", async (original) => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => native.desktop,
  loadDocumentSession: native.loadSession,
  saveDocumentSession: native.saveSession,
  listenForQuitFlushRequest: async (handler: NonNullable<typeof native.flush>) => {
    native.flush = handler;
    return () => { if (native.flush === handler) native.flush = undefined; };
  },
  confirmQuitAfterFlush: native.quit
}));
vi.mock("./nativeFileDialog", () => ({ save: native.save, prewarmNativeFileDialogs: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", async (original) => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(),
  writeTextFile: native.write
}));

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const tableDocument = () => parseDocument(JSON.parse(readFileSync("packages/fixtures/tables/sharpless-reagent-table.json", "utf8")));

it("keeps empty status space click-through and only the truncated text interactive", () => {
  const css = readFileSync("apps/desktop/src/App.css", "utf8");
  function rule(selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]+)\\}`, "m"));
    expect(match, selector).not.toBeNull();
    return match![1]!;
  }
  expect(rule(".status-row")).toContain("pointer-events: none;");
  expect(rule(".status-row")).toContain("align-items: baseline;");
  expect(rule(".status-row-main")).toContain("align-items: baseline;");
  expect(rule(".status-row-main")).toContain("flex: 1 1 auto;");
  const text = rule(".status-message,\n.status-modifier-hint");
  expect(text).toContain("flex: 0 1 auto;");
  expect(text).toContain("min-width: 0;");
  expect(text).toContain("text-overflow: ellipsis;");
  expect(text).toContain("overflow: hidden;");
  expect(text).toContain("white-space: nowrap;");
  const interactive = rule(".status-message");
  expect(interactive).toContain("pointer-events: auto;");
  expect(interactive).not.toMatch(/flex(?:-grow)?:/);
  expect(css).not.toContain(".status-message[data-file-warning-help]");
  expect(css).not.toContain(".status-message-slot");
  for (const selector of [".status-row", ".status-row-main", ".status-message,\n.status-modifier-hint", ".status-message"]) {
    expect(rule(selector)).not.toMatch(/\bcontain(?:-[\w-]+)?\s*:/);
  }
  expect(rule(".open-warnings-button")).toContain("flex: 0 0 auto;");
  expect(rule(".open-warnings-message")).not.toMatch(/(?:display|color|white-space):/);
});

describe("save warnings in the existing file warnings list", () => {
  let container: HTMLDivElement;
  let root: Root;
  let styles: HTMLStyleElement;

  beforeAll(() => {
    styles = document.createElement("style");
    styles.textContent = readFileSync("apps/desktop/src/App.css", "utf8");
    document.head.append(styles);
  });

  afterAll(() => styles.remove());

  beforeEach(() => {
    native.desktop = false;
    native.session = undefined;
    native.flush = undefined;
    native.quit.mockClear();
    native.loadSession.mockReset().mockImplementation(async () => native.session);
    native.saveSession.mockReset().mockImplementation(async (value) => {
      native.session = JSON.parse(JSON.stringify(value));
    });
    native.save.mockReset().mockResolvedValue("/tmp/table.chemdraft");
    native.write.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal("localStorage", new MemoryStorage());
    saveKeybindingSettings({ scheme: "chemdraw" });
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = vi.fn(() => "blob:save-warning-test");
      static revokeObjectURL = vi.fn();
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    native.desktop = false;
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function mount(initialDocument = tableDocument()) {
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialDocument,
        initialCrosshairsVisible: false,
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: false
      }));
    });
  }

  async function remount() {
    await act(async () => root.unmount());
    root = createRoot(container);
    await mount(createPhase4Document());
  }

  const bridge = () => window.__CHEMDRAFT_AGENT__!;
  const status = () => container.querySelector<HTMLElement>("[data-status-message]")!;
  /**
   * The file-warnings part of the status title, which begins with the status as displayed (a long
   * status wraps to three lines and then clamps); "" when the title is the status alone.
   */
  const warningsTitle = () => {
    const { title, textContent } = status();
    if (title === textContent) return "";
    return title.startsWith(`${textContent}\n\n`) ? title.slice(`${textContent}\n\n`.length) : title;
  };
  const button = () => container.querySelector<HTMLButtonElement>("[data-open-warnings-button]");
  const list = () => container.querySelector<HTMLElement>("[data-open-warnings-list]");

  async function command(id: string) {
    await act(async () => { await bridge().command(id); });
  }

  async function click(target: HTMLElement) {
    await act(async () => { target.click(); });
  }

  function expectStatusTooltip(messages: readonly string[]) {
    for (const message of messages) expect(status().title).toContain(message);
    expect(status().parentElement?.className).toBe("status-row-main");
    expect(status().nextElementSibling).toBe(button());
    expect(getComputedStyle(container.querySelector(".status-row")!).pointerEvents).toBe("none");
    expect(getComputedStyle(status().parentElement!).pointerEvents).toBe("none");
    expect(getComputedStyle(status()).pointerEvents).toBe("auto");
    expect(getComputedStyle(status()).flexGrow).toBe("0");
    // The status is one line while the warnings list is open, and wraps otherwise.
    expect(getComputedStyle(status()).whiteSpace).toBe(list() ? "nowrap" : "normal");
    expect(getComputedStyle(status()).textOverflow).toBe("ellipsis");
  }

  function expectReadableMessages(scope: Element, messages: readonly string[]) {
    const entries = [...scope.querySelectorAll<HTMLElement>(".open-warnings-message")];
    expect(entries.map(entry => entry.textContent)).toEqual(messages);
    for (const entry of entries) {
      expect(getComputedStyle(entry).visibility).toBe("visible");
    }
  }

  async function activate(index: number) {
    await click(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]!);
  }

  async function openWithWarnings() {
    const contents = readFileSync("packages/fixtures/cdxml/single-bond.cdxml", "utf8");
    const hash = new URLSearchParams({ openDocumentText: contents, displayName: "import.cdxml" });
    await act(async () => {
      window.history.replaceState(null, "", `/?agentBridge=1#${hash}`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      await bridge().waitForIdle();
    });
    expect(button()).not.toBeNull();
    expect(status().title).toContain("Opened import.cdxml");
    return warningsTitle();
  }

  function saveTooltip(filename: string, warnings: readonly { message: string }[]) {
    const count = warnings.length === 1 ? "1 warning" : `${warnings.length} warnings`;
    return [`Saved ${filename}: ${count}`, ...warnings.map((warning) => warning.message)].join("\n");
  }

  function warningFor(document: ChemDraftDocument) {
    const warning = createNativeSavePayload(document).warnings.find((warning) => warning.code === "cdxml.table_approximated");
    expect(warning).toBeDefined();
    return warning!;
  }

  it.each([false, true])("saves invalid carbon successfully and reports its warning even when ignored (%s)", async suppressed => {
    await mount(invalidCarbonDocument(suppressed));
    // Only the save boundary needs the native picker and write mocks.
    native.desktop = true;
    await command("document.saveAs");
    native.desktop = false;
    expect(native.write).toHaveBeenCalledTimes(1);
    expect(status().textContent).toBe("Saved table.chemdraft with 1 compatibility warning(s)");
    expect(status().title).toContain(invalidCarbonWarning);
    expect(button()?.textContent).toBe("1 warning");
    await click(button()!);
    const row = list()?.querySelector('[data-warning-code="export.invalid_structure"]');
    expect(row?.querySelector(".open-warnings-message")?.textContent).toBe(invalidCarbonWarning);
    await click(row!.querySelector<HTMLButtonElement>("[data-open-warning-show]")!);
    expect(bridge().snapshot().selection.objectIds).toEqual(["invalid_carbon"]);
  });

  it("puts every save warning in the status title on the content-sized pointer target and in the list", async () => {
    const document = tableDocument();
    // Also prove the tooltip retains multiple full messages, rather than only the first warning.
    const table = document.pages[0]!.objects[0]!;
    if (table.type !== "table") throw new Error("Expected the table fixture");
    table.rotation = 30;
    const payload = createNativeSavePayload(document);
    const warning = warningFor(document);
    await mount(document);
    expect(button()).toBeNull();

    await command("document.save");
    expect(status().textContent).toBe(`Saved ${payload.filename} with ${payload.warnings.length} compatibility warning(s)`);
    // The status as displayed, then the warnings on the lines after it.
    expect(status().title).toBe(`${status().textContent}\n\n${saveTooltip(payload.filename, payload.warnings)}`);
    expect(button()?.textContent).toBe(`${payload.warnings.length} warnings`);
    expect(button()?.title).toBe("Show the warnings from saving this document");
    expect(list()).toBeNull();
    expectStatusTooltip(payload.warnings.map(warning => warning.message));

    await click(button()!);
    expect(list()?.getAttribute("aria-label")).toBe(`Saved ${payload.filename}: ${payload.warnings.length} warnings`);
    const row = list()?.querySelector('[data-warning-code="cdxml.table_approximated"]');
    expect(row?.querySelector(".open-warnings-message")?.textContent).toBe(warning.message);
    for (const warning of payload.warnings) expect(list()?.textContent).toContain(warning.message);
    expectReadableMessages(list()!, payload.warnings.map(warning => warning.message));
    expect(warning.message).toContain("so other programs will not edit it as a table; ChemDraft reopens it exactly from the embedded ChemDraft payload.");
    expect(button()?.getAttribute("aria-controls")).toBe(list()?.id);
    expect(button()?.title).toBe("Hide the warnings from saving this document");
    const show = row!.querySelector<HTMLButtonElement>("[data-open-warning-show]")!;
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => { show.dispatchEvent(press); });
    expect(press.defaultPrevented).toBe(true);
    await click(show);
    expect(bridge().snapshot().selection.objectIds).toEqual([table.id]);

    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(list()).toBeNull();
    expect(button()).not.toBeNull();
    await click(button()!);
    expect(list()).not.toBeNull();
  });

  it("offers neither a button nor a list for a clean save", async () => {
    await mount(createPhase4Document("Clean"));
    await command("document.save");
    expect(status().textContent).toBe("Saved Clean.chemdraft");
    // No warnings: the title is the status alone.
    expect(status().title).toBe("Saved Clean.chemdraft");
    expect(button()).toBeNull();
    expect(list()).toBeNull();
  });

  it("clears an earlier save report and its open list when the next save has no warnings", async () => {
    await mount();
    await command("document.save");
    await click(button()!);
    await command("edit.selectAll");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });
    expect(bridge().snapshot().document.pages[0]!.objects).toHaveLength(0);
    await command("document.save");
    expect(button()).toBeNull();
    expect(list()).toBeNull();
    expect(warningsTitle()).toBe("");
  });

  it("keeps the open report, button, list and tooltip after an unchanged clean save", async () => {
    await mount(createPhase4Document());
    const openTooltip = await openWithWarnings();
    const count = button()!.textContent;
    await click(button()!);
    const openHeading = list()!.getAttribute("aria-label");
    const messages = [...list()!.querySelectorAll(".open-warnings-message")].map((row) => row.textContent!);
    expectReadableMessages(list()!, messages);
    expectStatusTooltip(messages);
    expect(createNativeSavePayload(bridge().snapshot().document).warnings).toHaveLength(0);

    await command("document.save");
    expect(status().textContent).toMatch(/^Saved .*\.chemdraft$/);
    expect(warningsTitle()).toBe(openTooltip);
    expect(button()?.textContent).toBe(count);
    expect(button()?.title).toBe("Show the warnings from opening this document");
    await click(button()!);
    expect(list()?.getAttribute("aria-label")).toBe(openHeading);
    expect([...list()!.querySelectorAll(".open-warnings-message")].map((row) => row.textContent)).toEqual(messages);
  });

  it("shows labelled open and save groups in order, replacing and clearing only save findings", async () => {
    await mount(createPhase4Document());
    const openTooltip = await openWithWarnings();
    const openCount = Number(button()!.textContent!.split(" ")[0]);
    await command(tableInsertCommandId(2, 2, 1));
    const payload = createNativeSavePayload(bridge().snapshot().document);
    expect(payload.warnings.length).toBeGreaterThan(0);
    await command("document.save");
    expect(warningsTitle()).toBe(`${openTooltip}\n\n${saveTooltip(payload.filename, payload.warnings)}`);
    expect(button()?.textContent).toBe(`${openCount + payload.warnings.length} warnings`);
    expect(button()?.title).toBe("Show the warnings from opening and saving this document");
    await click(button()!);
    const groups = list()!.querySelectorAll("section");
    expect(groups).toHaveLength(2);
    expect(groups[0]!.getAttribute("aria-label")).toMatch(/^Opened import.cdxml/);
    expect(groups[1]!.getAttribute("aria-label")).toMatch(/^Saved /);
    expect(groups[0]!.textContent).not.toContain("Table written");
    for (const warning of payload.warnings) expect(groups[1]!.textContent).toContain(warning.message);
    const allMessages = [...list()!.querySelectorAll(".open-warnings-message")].map(row => row.textContent!);
    expectStatusTooltip(allMessages);
    expectReadableMessages(list()!, allMessages);
    expect(button()?.getAttribute("aria-controls")).toBe(list()?.id);

    // Repeating the save replaces its report, without duplicating findings or changing the open report.
    await command("document.save");
    expect(warningsTitle()).toBe(`${openTooltip}\n\n${saveTooltip(payload.filename, payload.warnings)}`);
    await click(button()!);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(list()).toBeNull();
    expect(button()).not.toBeNull();

    // Undo the inserted table, then a clean save leaves only the original open report.
    await command("edit.undo");
    expect(createNativeSavePayload(bridge().snapshot().document).warnings).toHaveLength(0);
    await command("document.save");
    expect(warningsTitle()).toBe(openTooltip);
    await click(button()!);
    expect(list()?.getAttribute("aria-label")).toMatch(/^Opened import.cdxml/);
    expect(list()?.textContent).not.toContain("Saved ");
  });

  it("serializes and restores separate open and save reports, including an inactive tab", async () => {
    native.desktop = true;
    await mount(createPhase4Document());
    const openTooltip = await openWithWarnings();
    await command(tableInsertCommandId(2, 2, 1));
    await command("document.save");
    const combinedTooltip = warningsTitle();
    expect(combinedTooltip).toContain(openTooltip);
    expect(combinedTooltip).toContain("Saved table.chemdraft");
    await click(button()!);
    const headings = [...list()!.querySelectorAll("section")].map(section => section.getAttribute("aria-label"));
    expect(headings).toHaveLength(2);

    await command("document.new");
    await act(async () => { await native.flush!("committed", 42); });
    expect(native.quit).toHaveBeenCalledExactlyOnceWith(42);
    const saved = native.session as { tabs: { openWarnings: unknown; saveWarnings: unknown }[] };
    expect(saved.tabs[0]!.openWarnings).toMatchObject({ displayName: "import.cdxml" });
    expect(saved.tabs[0]!.saveWarnings).toMatchObject({ operation: "save", displayName: "table.chemdraft" });
    await remount();
    expect(button()).toBeNull();
    await activate(0);
    expect(warningsTitle()).toBe(combinedTooltip);
    await click(button()!);
    expect([...list()!.querySelectorAll("section")].map(section => section.getAttribute("aria-label"))).toEqual(headings);
  });

  it("round-trips a save-only tab without inventing an open report", async () => {
    native.desktop = true;
    await mount();
    await command("document.save");
    const tooltip = warningsTitle();
    const count = button()!.textContent;
    await act(async () => { await native.flush!("committed", 42); });
    expect(native.quit).toHaveBeenCalledExactlyOnceWith(42);
    const saved = native.session as { tabs: { openWarnings?: unknown; saveWarnings?: unknown }[] };
    expect(saved.tabs[0]!.openWarnings).toBeUndefined();
    expect(saved.tabs[0]!.saveWarnings).toMatchObject({ operation: "save" });

    await remount();
    expect(warningsTitle()).toBe(tooltip);
    expect(button()?.textContent).toBe(count);
    expect(button()?.title).toBe("Show the warnings from saving this document");
    await click(button()!);
    expect(list()?.getAttribute("aria-label")).toMatch(/^Saved table.chemdraft/);
    expect(list()?.textContent).not.toContain("Opened ");
    await act(async () => { await native.flush!("committed", 43); });
    expect(native.quit).toHaveBeenLastCalledWith(43);
    expect((native.session as typeof saved).tabs[0]!.openWarnings).toBeUndefined();
    expect((native.session as typeof saved).tabs[0]!.saveWarnings).toEqual(saved.tabs[0]!.saveWarnings);
  });

  it.each([undefined, "open", "save"] as const)("restores a legacy single report with operation %s", async operation => {
    native.desktop = true;
    const report = {
      ...(operation ? { operation } : {}),
      displayName: "legacy.chemdraft", sourceLabel: "ChemDraft CDXML envelope",
      warnings: [{ code: "legacy", message: "Kept legacy warning." }]
    };
    native.session = {
      ...buildDocumentSessionEnvelope(createNativeSavePayload(tableDocument()),
        { dirty: false }, "legacy.chemdraft", false),
      openWarnings: report
    };
    await mount(createPhase4Document());
    await click(button()!);
    expect(list()?.getAttribute("aria-label")).toMatch(operation === "save" ? /^Saved legacy/ : /^Opened legacy/);
    expect(list()?.textContent).toContain("Kept legacy warning.");
    // A clean save clears only save findings, proving legacy reports landed in the right slot.
    await command("edit.selectAll");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });
    await command("document.save");
    if (operation === "save") expect(button()).toBeNull();
    else expect(status().title).toContain("Kept legacy warning.");
  });

  it.each(["openWarnings", "saveWarnings"])("drops malformed %s without losing the other report or document", async field => {
    native.desktop = true;
    const report = { displayName: "kept.chemdraft", sourceLabel: "ChemDraft CDXML envelope",
      warnings: [{ code: "kept", message: "Kept valid report." }] };
    native.session = {
      ...buildDocumentSessionEnvelope(createNativeSavePayload(tableDocument()),
        { dirty: false }, "kept.chemdraft", false),
      openWarnings: report,
      saveWarnings: { ...report, operation: "save" },
      [field]: { ...report, warnings: [{ code: "bad", message: "Malformed report.", atomIds: [42] }] }
    };
    await mount(createPhase4Document());
    expect(bridge().snapshot().document.pages[0]!.objects[0]!.type).toBe("table");
    await click(button()!);
    expect(list()?.getAttribute("aria-label")).toMatch(field === "openWarnings" ? /^Saved kept/ : /^Opened kept/);
    expect(list()?.textContent).toContain("Kept valid report.");
    expect(list()?.textContent).not.toContain("Malformed report.");
  });

  it("keeps both reports on tab A apart from saves on tab B and drops both on close", async () => {
    await mount(createPhase4Document());
    const openTooltip = await openWithWarnings();
    await command(tableInsertCommandId(2, 2, 1));
    await command("document.save");
    const combinedTooltip = warningsTitle();
    expect(combinedTooltip).toContain(openTooltip);
    await click(button()!);

    await command("document.new");
    expect(button()).toBeNull();
    expect(list()).toBeNull();
    await command("document.save");
    expect(warningsTitle()).toBe("");
    await activate(0);
    expect(warningsTitle()).toBe(combinedTooltip);
    expect(list()).toBeNull();
    await click(button()!);
    expect(list()!.querySelectorAll("section")).toHaveLength(2);

    // Saving B with its own warnings must not show A's import findings there.
    await activate(1);
    await command(tableInsertCommandId(3, 2, 1));
    await command("document.save");
    expect(status().title).not.toContain(openTooltip);
    await click(button()!);
    expect(list()?.getAttribute("aria-label")).toMatch(/^Saved /);
    expect(list()?.textContent).not.toContain("Opened import.cdxml");

    await activate(0);
    expect(warningsTitle()).toBe(combinedTooltip);
    await command("document.closeTab");
    expect(status().title).not.toContain(openTooltip);
    await command("document.new");
    expect(button()).toBeNull();
    expect(list()).toBeNull();
    expect(warningsTitle()).toBe("");
  });

  it("keeps save warnings with their tab and clears the visible list on tab changes", async () => {
    await mount();
    await command("document.save");
    const warningText = warningsTitle();
    await click(button()!);
    await command("document.new");
    expect(button()).toBeNull();
    expect(list()).toBeNull();
    expect(warningsTitle()).toBe("");
    await command("document.save");

    await activate(0);
    expect(button()?.textContent).toBe("1 warning");
    expect(warningsTitle()).toBe(warningText);
    expect(list()).toBeNull();
    await click(button()!);
    expect(list()?.textContent).toContain(warningFor(tableDocument()).message);

    await activate(1);
    expect(button()).toBeNull();
    expect(list()).toBeNull();
    expect(status().textContent).toBe("Saved Untitled.chemdraft");
    expect(warningsTitle()).toBe("");
  });

  it("preserves open warnings on the saved tab when a native write completes after switching tabs", async () => {
    await mount(createPhase4Document());
    const openTooltip = await openWithWarnings();
    const openCount = Number(button()!.textContent!.split(" ")[0]);
    await command(tableInsertCommandId(2, 2, 1));
    const payload = createNativeSavePayload(bridge().snapshot().document);
    expect(payload.warnings).toHaveLength(1);
    let finishWrite!: () => void;
    native.write.mockImplementationOnce(() => new Promise<void>((resolve) => { finishWrite = resolve; }));
    // Mount in browser mode; only the save boundary needs the native picker and write mocks.
    native.desktop = true;
    let saving!: Promise<unknown>;
    await act(async () => {
      saving = bridge().command("document.save");
      await vi.waitFor(() => expect(native.write).toHaveBeenCalled());
    });
    native.desktop = false;
    await command("document.new");
    await act(async () => { finishWrite(); await saving; });
    expect(button()).toBeNull();
    expect(warningsTitle()).toBe("");

    await activate(0);
    expect(status().textContent).toBe("Saved table.chemdraft with 1 compatibility warning(s)");
    expect(button()?.textContent).toBe(`${openCount + payload.warnings.length} warnings`);
    await click(button()!);
    expect(list()?.getAttribute("aria-label")).toContain("Saved table.chemdraft: 1 warning");
    expect(list()?.getAttribute("aria-label")).toContain("Opened import.cdxml");
    expect(list()!.querySelectorAll("section")).toHaveLength(2);
    expect(list()?.textContent).toContain(payload.warnings[0]!.message);
    expect(warningsTitle()).toBe(`${openTooltip}\n\n${saveTooltip("table.chemdraft", payload.warnings)}`);
  });
});
