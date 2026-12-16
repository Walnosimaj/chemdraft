// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FileWarningsAction, FileWarningsSnapshot } from "./fileWarningsProtocol";
import type { OpenWarningsReport } from "./openWarnings";
import { STATUS_MESSAGE_LINE_LIMIT, useNativeFileWarnings } from "./useNativeFileWarnings";
import { OpenWarningsList } from "./OpenWarningsList";

const native = vi.hoisted(() => ({ desktop: true, invoke: vi.fn(async (_command: string, _args?: unknown) => {}) }));
vi.mock("./window-manager", () => ({ isDesktopRuntime: () => native.desktop, currentWindowLogicalPosition: async () => ({ x: 100, y: 200 }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke, Channel: class { onmessage = (_action: FileWarningsAction) => {}; } }));
const drawing = openChemDraftPayload(readFileSync("packages/fixtures/cdxml/invalid-element.cdxml", "utf8")).document!;
const object = drawing.pages[0].objects[0]!;
const reports: OpenWarningsReport[] = [{ displayName: "import.cdxml", sourceLabel: "CDXML", warnings: [{ code: "warning", message: "Preserved warning", sourceObjectId: object.id }] }];
const show = vi.fn(), close = vi.fn(), error = vi.fn();
function Harness({ shown = true, tabId = "first", document = drawing }) {
  const fallback = useNativeFileWarnings(shown, tabId, reports, document, show, close, error);
  return shown && fallback ? <OpenWarningsList report={reports[0]!} document={document} onShow={show} onClose={close} /> : null;
}
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks(); native.desktop = true;
  native.invoke.mockResolvedValue(undefined);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
function opening(index = 0) {
  return native.invoke.mock.calls.filter(([command]) => command === "file_warnings_open")[index]![1] as {
    snapshot: FileWarningsSnapshot; anchor: { x: number; y: number }; onAction: { onmessage: (action: FileWarningsAction) => void };
  };
}

it.each([20, 40, 58, 80])("anchors above a status row of height %i", async height => {
  const button = document.createElement("button");
  button.dataset.openWarningsButton = "";
  button.getBoundingClientRect = () => ({ left: 8, top: 780, height: 20 }) as DOMRect;
  const row = document.createElement("div");
  row.dataset.statusRow = "";
  row.getBoundingClientRect = () => ({ top: 800 - height, bottom: 800 }) as DOMRect;
  document.body.append(row);
  document.body.append(button);
  try {
    await act(async () => root.render(<Harness />));
    expect(opening().anchor).toEqual({ x: 108, y: 200 + (height > 60 ? 800 - height : 740) });
    if (height === 58) expect(opening().anchor.y).toBeLessThan(200 + 800 - height);
  } finally {
    button.remove();
    row.remove();
  }
});

it.each([[false, true, 977], [true, false, 951], [false, false, 200 + window.innerHeight]])(
  "keeps fallback anchors (row: %s, button: %s)", async (hasRow, hasButton, y) => {
    const button = document.createElement("button");
    button.dataset.openWarningsButton = "";
    button.getBoundingClientRect = () => ({ left: 8, top: 777, height: 20 }) as DOMRect;
    const row = document.createElement("div");
    row.dataset.statusRow = "";
    row.getBoundingClientRect = () => ({ top: 751, bottom: 800 }) as DOMRect;
    if (hasRow) document.body.append(row);
    if (hasButton) document.body.append(button);
    try {
      await act(async () => root.render(<Harness />));
      expect(opening().anchor).toEqual({ x: 108, y });
    } finally {
      button.remove();
      row.remove();
    }
  },
);

it("keeps the status line limit in sync with CSS", () => {
  const css = readFileSync("apps/desktop/src/App.css", "utf8");
  const rule = css.match(/\.status-message\s*\{([^}]*)\}/)?.[1];
  expect(rule).toMatch(new RegExp(`-webkit-line-clamp:\\s*${STATUS_MESSAGE_LINE_LIMIT}\\s*;`));
});

it("routes live Show actions to the owner, rejects an old tab session, and closes on its toggle", async () => {
  await act(async () => root.render(<Harness />));
  const first = opening();
  const action = { kind: "show" as const, sessionId: first.snapshot.sessionId, revision: first.snapshot.revision, reportIndex: 0, warningIndex: 0 };
  act(() => first.onAction.onmessage(action));
  expect(show).toHaveBeenCalledWith({ objectId: object.id, atomIds: [], bondIds: [] }, expect.any(String));
  show.mockClear();
  await act(async () => root.render(<Harness tabId="second" />));
  act(() => first.onAction.onmessage(action));
  expect(show).not.toHaveBeenCalled();
  expect(native.invoke).toHaveBeenCalledWith("file_warnings_close", { sessionId: first.snapshot.sessionId });
  const second = opening(1);
  await act(async () => root.render(<Harness shown={false} tabId="second" />));
  expect(native.invoke).toHaveBeenCalledWith("file_warnings_close", { sessionId: second.snapshot.sessionId });
  expect(error).not.toHaveBeenCalled();
});

it("publishes missing targets after edits and ignores stale Show deliveries", async () => {
  await act(async () => root.render(<Harness />));
  const first = opening();
  const edited = { ...drawing, pages: drawing.pages.map(page => ({ ...page, objects: [] })) };
  await act(async () => root.render(<Harness document={edited} />));
  const publication = native.invoke.mock.calls.find(([command]) => command === "file_warnings_publish")![1] as { snapshot: FileWarningsSnapshot };
  expect(publication.snapshot.reports[0]!.rows[0]).toMatchObject({ missing: true, canShow: false });
  act(() => first.onAction.onmessage({ kind: "show", sessionId: first.snapshot.sessionId, revision: first.snapshot.revision, reportIndex: 0, warningIndex: 0 }));
  expect(show).not.toHaveBeenCalled();
});

it("does not create a native window for the browser fallback", async () => {
  native.desktop = false;
  await act(async () => root.render(<Harness />));
  expect(native.invoke).not.toHaveBeenCalled();
  expect(container.querySelector("[data-open-warnings-list]")).not.toBeNull();
});

it.each(["refused", "unavailable", "publish", "reveal"])("keeps a usable HTML list after native warnings are %s", async failure => {
  native.invoke.mockImplementation(async command => {
    if (failure !== "reveal" && command === (failure === "publish" ? "file_warnings_publish" : "file_warnings_open")) throw new Error(failure);
  });
  await act(async () => root.render(<Harness />));
  if (failure === "publish") await act(async () => root.render(<Harness document={{ ...drawing }} />));
  if (failure === "reveal") {
    const session = opening();
    await act(async () => session.onAction.onmessage({ kind: "unavailable", sessionId: session.snapshot.sessionId,
      revision: session.snapshot.revision, message: "reveal" }));
  }
  expect(container.querySelector("[data-open-warnings-list]")).not.toBeNull();
  expect(container.textContent).toContain("Preserved warning");
  expect(close).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith(expect.stringContaining(failure));
  expect(native.invoke).toHaveBeenCalledWith("file_warnings_close", expect.anything());
  act(() => container.querySelector<HTMLButtonElement>("[data-open-warning-show]")!.click());
  expect(show).toHaveBeenCalledWith({ objectId: object.id, atomIds: [], bondIds: [] }, expect.any(String));
  act(() => container.querySelector<HTMLButtonElement>("[aria-label='Close the warnings list']")!.click());
  expect(close).toHaveBeenCalledOnce();
  await act(async () => root.render(<Harness shown={false} />));
  native.invoke.mockResolvedValue(undefined);
  await act(async () => root.render(<Harness />));
  expect(container.querySelector("[data-open-warnings-list]")).toBeNull();
});
