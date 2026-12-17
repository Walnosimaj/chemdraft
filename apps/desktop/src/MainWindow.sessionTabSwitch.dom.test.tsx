// @vitest-environment jsdom
import { act } from "react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { activateDocumentTabCommandId, closeDocumentTabCommandId } from "./commands";
import { inspectStructureInWorker } from "./depiction2d/identityInspect";
import { createNativeSavePayload, createPhase4Document } from "./documentWorkflow";
import { setNativePromptProvider, type NativePromptOptions } from "./nativePrompt";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { ALL_SESSION_DRIVERS, SESSION_PLATFORMS, sessionDriver, type SessionDriver, type SessionGesture, type SessionHost,
  type SessionPlatform } from "./testSupport/sessionDrivers";
import { expectHeld, expectHistory, expectQuiet, expectReleased, expectSameChemistry, keyWitnessed, readState,
  withSessionHost } from "./testSupport/sessionAssertions";

beforeAll(async () => { installDomRdkitLoader(); await ensureRdkit(); });
afterAll(() => resetRdkitForTesting());

type TabState = ReturnType<typeof readState>;
type MoleculePart = ReturnType<SessionHost["snapshot"]>["selectedNativeMoleculePart"];
interface Depths { past: number; future: number }
interface Armed {
  driver: SessionDriver;
  pointerId: number;
  before: TabState;
  depths: Depths;
  heldBy: Element | undefined;
  part: MoleculePart | undefined;
  releases: number;
  foreignReleases: number;
}
interface OtherTab { id: string; state: TabState }

const PREVIEW_SELECTORS: readonly string[] = ALL_SESSION_DRIVERS.flatMap(driver => driver.previewSelector ? [driver.previewSelector] : []);
const READOUT_SELECTORS: Readonly<Record<string, string>> = {
  "rotate-molecule": '[data-rotate-readout="true"]',
  "rotate-graphic": '[data-rotate-readout="true"]',
  "resize-molecule": '[data-object-resize-readout="true"]',
  "resize-graphic": '[data-object-resize-readout="true"]'
};
const NEW_AND_CLOSE_DRIVERS = ["object-drag-graphic", "placement-chain-on-atom", "bond-draw", "polyline-draw", "table-column-drag"] as const;
const OPEN_DRIVERS = [...NEW_AND_CLOSE_DRIVERS, "freehand"] as const;
const REUSES_PRISTINE_TAB = new Set(["polyline-draw", "freehand"]);

function platformAt(index: number): SessionPlatform {
  return SESSION_PLATFORMS[index % SESSION_PLATFORMS.length];
}

function tableResizer(host: SessionHost, fixture: ChemDraftDocument): HTMLElement {
  const table = fixture.pages[0].objects.find(object => object.type === "table");
  if (!table || table.type !== "table") throw new Error("Expected the fixture's table.");
  const resizer = host.container.querySelector<HTMLElement>(`[data-table-column-resizer="${table.columns[0].id}"]`);
  if (!resizer) throw new Error("Expected the column resizer.");
  return resizer;
}

function tabTitle(host: SessionHost, tabId: string): string | null | undefined {
  return host.container.querySelector(`.document-tab[data-document-tab-id="${tabId}"] [role="tab"]`)?.getAttribute("title");
}

/** Depths 0/0 by the two flags; any other depth by walking history. Call after the state was read, never while held. */
async function expectDepths(host: SessionHost, state: TabState, depths: Depths) {
  if (depths.past === 0 && depths.future === 0) {
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
  } else await expectHistory(host, depths);
}

function expectTabEquals(host: SessionHost, tab: OtherTab) {
  const state = readState(host);
  expect(state.tabId).toBe(tab.id);
  expect(state.document).toEqual(tab.state.document);
  expect(state.status).toBe(tab.state.status);
  expect(state.dirty).toBe(tab.state.dirty);
  expect(state.canUndo).toBe(tab.state.canUndo);
  expect(state.canRedo).toBe(tab.state.canRedo);
}

async function addOtherTab(host: SessionHost): Promise<OtherTab> {
  await host.command("document.new");
  const id = host.activeTabId();
  expect(id).not.toBe("initial");
  const state = readState(host);
  await host.command(activateDocumentTabCommandId("initial"));
  expect(host.activeTabId()).toBe("initial");
  return { id, state };
}

/** The setup proof shared by the armed gesture and the fresh one. */
function proveHeld(host: SessionHost, driver: SessionDriver, gesture: SessionGesture, pointerId: number, before: TabState, fixture: ChemDraftDocument) {
  expect(host.activeTabId()).toBe("initial");
  expect(gesture.tabId).toBe("initial");
  const heldBy = expectHeld(host, pointerId, driver.captureOwnerKind);
  if (driver.captureOwnerKind !== "none") expect(heldBy).toBe(gesture.captureOwner());
  if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector), driver.previewSelector).not.toBeNull();
  if (driver.previewsInDocument) expect(host.document()).not.toEqual(before.document);
  if (driver.id === "table-column-drag") expect(tableResizer(host, fixture).style.left).toBe("137px");
  const readout = READOUT_SELECTORS[driver.id];
  if (readout) expect(host.container.querySelector(readout), readout).not.toBeNull();
  return heldBy;
}

async function arm(host: SessionHost, driver: SessionDriver, fixture: ChemDraftDocument, pointerId: number, depths: Depths): Promise<Armed> {
  if (driver.prepare) await driver.prepare(host);
  const before = readState(host);
  expect(before.tabId).toBe("initial");
  await expectDepths(host, before, depths);
  const part = driver.id === "part-drag" ? host.snapshot().selectedNativeMoleculePart : undefined;
  if (driver.id === "part-drag") expect(part).toBeDefined();
  const gesture = await driver.begin(host, { tabId: "initial", pointerId });
  const heldBy = proveHeld(host, driver, gesture, pointerId, before, fixture);
  return { driver, pointerId, before, depths, heldBy, part,
    releases: host.captures.releases.length, foreignReleases: host.captures.foreignReleases.length };
}

async function expectEnded(host: SessionHost, armed: Armed) {
  const { driver, pointerId, heldBy } = armed;
  expectQuiet(host, { absent: [...PREVIEW_SELECTORS] });
  expect(host.captures.foreignReleases.slice(armed.foreignReleases)).toEqual([]);
  if (driver.captureOwnerKind === "none") {
    expectHeld(host, pointerId, "none");
  } else if (driver.id === "table-column-drag") {
    if (!heldBy) throw new Error("Expected the resizer to have held the pointer.");
    expect(heldBy.isConnected).toBe(false);
    expect(host.captures.releases.slice(armed.releases).filter(record => record.pointerId === pointerId)).toEqual([]);
    // A browser drops the capture of a removed element by itself.
    await host.loseCapture(pointerId, heldBy);
    expect(host.captures.owner(pointerId)).toBeUndefined();
  } else {
    expect(expectReleased(host, pointerId, "release")).toBe(heldBy);
  }
}

async function expectRestored(host: SessionHost, armed: Armed, pristine: ChemDraftDocument, fixture: ChemDraftDocument) {
  const { before, driver } = armed;
  const state = readState(host);
  expect(state.tabId).toBe("initial");
  expect(state.document).toEqual(before.document);
  expect(state.dirty).toBe(before.dirty);
  expect(state.canUndo).toBe(before.canUndo);
  expect(state.canRedo).toBe(before.canRedo);
  expectSameChemistry(state.document, pristine);
  await expectDepths(host, state, armed.depths);
  expectQuiet(host, { absent: [...PREVIEW_SELECTORS] });
  if (driver.id === "part-drag") expect(host.snapshot().selectedNativeMoleculePart).toEqual(armed.part);
  if (driver.id === "table-column-drag") expect(tableResizer(host, fixture).style.left).toBe("97px");
}

async function fresh(host: SessionHost, driver: SessionDriver, fixture: ChemDraftDocument, pointerId: number, depths: Depths) {
  if (host.container.querySelector("[data-active-tool]")?.getAttribute("data-active-tool") !== driver.tool) await host.command(driver.tool);
  // Part-drag's additive Shift press is not repeatable; its selection was proven to survive.
  if (driver.prepare && driver.id !== "part-drag") await driver.prepare(host);
  const d0 = readState(host);
  const gesture = await driver.begin(host, { tabId: "initial", pointerId });
  proveHeld(host, driver, gesture, pointerId, d0, fixture);
  await gesture.release();
  driver.checkRelease(host, d0.document, gesture);
  const released = readState(host);
  expect(released.dirty).toBe(driver.writesOnRelease ? true : d0.dirty);
  if (driver.writesOnRelease) {
    const { undoStatus, redoStatus } = driver;
    expect(undoStatus).toBeDefined();
    expect(redoStatus).toBeDefined();
    if (undoStatus === undefined || redoStatus === undefined) throw new Error(`${driver.id} writes without Undo and Redo statuses.`);
    const { stacks } = await expectHistory(host, { past: depths.past + 1, future: 0, undo: [undoStatus], redo: [redoStatus] });
    expect(stacks.past[0]).toEqual(d0.document);
  } else await expectDepths(host, released, depths);
  if (driver.id === "eraser-sweep") {
    const molecule = released.document.pages[0].objects.find(object => object.type === "molecule");
    if (!molecule || molecule.type !== "molecule") throw new Error("Expected molecule.");
    const module = await ensureRdkit();
    const warnings: string[] = [];
    const actual = inspectStructureInWorker(module, stereoPerceptionMolfile(molecule, warnings));
    const expected = inspectStructureInWorker(module, "CCCCCCCCCCCCC.CCCCCCCCCCCCC");
    expect(actual.valid).toBe(true); expect(expected.valid).toBe(true);
    if (!actual.valid || !expected.valid) throw new Error("Expected valid structures.");
    expect(actual.canonicalSmiles).toBe(expected.canonicalSmiles);
  }
}

function mount(driver: SessionDriver, platform: SessionPlatform,
  run: (host: SessionHost, fixture: ChemDraftDocument, pristine: ChemDraftDocument) => Promise<void>) {
  const fixture = driver.document();
  const pristine = structuredClone(fixture);
  return withSessionHost({ document: fixture, platform, tool: driver.tool }, host => run(host, fixture, pristine));
}

const ZERO: Depths = { past: 0, future: 0 };

async function tabSwitchRow(driver: SessionDriver, platform: SessionPlatform) {
  await mount(driver, platform, async (host, fixture, pristine) => {
    const other = await addOtherTab(host);
    const armed = await arm(host, driver, fixture, 41, ZERO);
    await host.command(activateDocumentTabCommandId(other.id));
    expectTabEquals(host, other);
    await expectEnded(host, armed);
    await host.command(activateDocumentTabCommandId("initial"));
    await expectRestored(host, armed, pristine, fixture);
    await fresh(host, driver, fixture, 42, ZERO);
  });
}

async function tabChordRow(driver: SessionDriver, platform: SessionPlatform, shiftKey: boolean) {
  await mount(driver, platform, async (host, fixture, pristine) => {
    const second = await addOtherTab(host);
    const third = await addOtherTab(host);
    expect(new Set(["initial", second.id, third.id]).size).toBe(3);
    const armed = await arm(host, driver, fixture, 43, ZERO);
    await keyWitnessed(host, "Tab", shiftKey ? { ctrlKey: true, shiftKey: true, code: "Tab" } : { ctrlKey: true, code: "Tab" });
    expectTabEquals(host, shiftKey ? third : second);
    // A keyup without Shift ends the held Shift, which would otherwise make the fresh press additive.
    await host.keyUp("Tab", { code: "Tab" });
    await expectEnded(host, armed);
    await host.command(activateDocumentTabCommandId("initial"));
    await expectRestored(host, armed, pristine, fixture);
    await fresh(host, driver, fixture, 42, ZERO);
  });
}

async function newRow(driver: SessionDriver, platform: SessionPlatform, trigger: (host: SessionHost) => Promise<void>) {
  await mount(driver, platform, async (host, fixture, pristine) => {
    const armed = await arm(host, driver, fixture, 44, ZERO);
    await trigger(host);
    const state = readState(host);
    expect(state.tabId).not.toBe("initial");
    expect(state.status).toBe("Blank native document");
    for (const page of state.document.pages) expect(page.objects).toEqual([]);
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(state.dirty).toBe(false);
    await expectEnded(host, armed);
    await host.command(activateDocumentTabCommandId("initial"));
    await expectRestored(host, armed, pristine, fixture);
    await fresh(host, driver, fixture, 45, ZERO);
  });
}

async function closeRow(driver: SessionDriver, platform: SessionPlatform, trigger: (host: SessionHost) => Promise<void>) {
  await mount(driver, platform, async (host, fixture) => {
    const other = await addOtherTab(host);
    const armed = await arm(host, driver, fixture, 46, ZERO);
    await trigger(host);
    expect(host.container.querySelector('.document-tab[data-document-tab-id="initial"]')).toBeNull();
    expectTabEquals(host, other);
    await expectEnded(host, armed);
  });
}

describe("tab switch by command", () => {
  ALL_SESSION_DRIVERS.forEach((driver, index) => {
    const platform = platformAt(index);
    it(`${driver.id} on ${platform}: a tab switch rolls back, releases and leaves the other tab untouched`, async () => {
      await tabSwitchRow(driver, platform);
    });
  });
});

describe.each(SESSION_PLATFORMS)("keys (%s)", platform => {
  it(`placement-chain-on-atom on ${platform}: Control+Tab rolls back and releases`, async () => {
    await tabChordRow(sessionDriver("placement-chain-on-atom"), platform, false);
  });
  it(`object-drag-graphic on ${platform}: Control+Shift+Tab rolls back and releases`, async () => {
    await tabChordRow(sessionDriver("object-drag-graphic"), platform, true);
  });
  it(`bond-draw on ${platform}: Cmd or Ctrl+N rolls back and releases`, async () => {
    await newRow(sessionDriver("bond-draw"), platform, host => host.commandKey("n", { code: "KeyN" }));
  });
  it(`lasso on ${platform}: Cmd or Ctrl+W closes the tab and ends the gesture`, async () => {
    await closeRow(sessionDriver("lasso"), platform, host => host.commandKey("w", { code: "KeyW" }));
  });
});

describe("File > New by command", () => {
  NEW_AND_CLOSE_DRIVERS.forEach((id, index) => {
    const platform = platformAt(index);
    it(`${id} on ${platform}: File > New rolls back, releases and opens a blank tab`, async () => {
      await newRow(sessionDriver(id), platform, host => host.command("document.new"));
    });
  });
});

describe("close by command", () => {
  NEW_AND_CLOSE_DRIVERS.forEach((id, index) => {
    const platform = platformAt(index);
    it(`${id} on ${platform}: closing the tab ends the gesture and leaves the other tab untouched`, async () => {
      await closeRow(sessionDriver(id), platform, host => host.command(closeDocumentTabCommandId("initial")));
    });
  });

  it("object-drag-graphic on macos: closing an unsaved tab rolls back before the prompt, and Cancel keeps it", async () => {
    const driver = sessionDriver("object-drag-graphic");
    await mount(driver, "macos", async (host, fixture, pristine) => {
      const other = await addOtherTab(host);
      await host.command("layout.rotate90");
      await host.command("edit.undo");
      const undone = readState(host);
      expect(undone.canUndo).toBe(false);
      expect(undone.canRedo).toBe(true);
      expect(undone.dirty).toBe(true);
      await expectHistory(host, { past: 0, future: 1 });
      const depths = { past: 0, future: 1 };
      const armed = await arm(host, driver, fixture, 47, depths);
      const pending: { current?: { prompt: NativePromptOptions; resolve: (id: string) => void } } = {};
      const restorePromptProvider = setNativePromptProvider(prompt => new Promise(resolve => { pending.current = { prompt, resolve }; }));
      try {
        await host.command(closeDocumentTabCommandId("initial"));
        const asked = pending.current;
        if (!asked) throw new Error("Expected the close prompt.");
        expect(asked.prompt.title).toBe("Save changes before closing?");
        const waiting = readState(host);
        expect(waiting.tabId).toBe("initial");
        expect(waiting.document).toEqual(armed.before.document);
        expect(waiting.dirty).toBe(true);
        expect(waiting.canUndo).toBe(false);
        expect(waiting.canRedo).toBe(true);
        await expectEnded(host, armed);
        const cancel = asked.prompt.choices.find(choice => choice.label === "Cancel");
        if (!cancel) throw new Error("Expected a Cancel choice.");
        await act(async () => { asked.resolve(cancel.id); });
      } finally {
        restorePromptProvider();
      }
      // Tab activation is ignored while the question is open, so reaching the other tab proves it cleared.
      await host.command(activateDocumentTabCommandId(other.id));
      expectTabEquals(host, other);
      await host.command(activateDocumentTabCommandId("initial"));
      await expectRestored(host, armed, pristine, fixture);
      await fresh(host, driver, fixture, 48, depths);
    });
  });
});

describe("external open", () => {
  OPEN_DRIVERS.forEach((id, index) => {
    const platform = platformAt(index);
    const pristineTab = REUSES_PRISTINE_TAB.has(id);
    it(`${id} on ${platform}: an external open rolls back and releases${pristineTab ? ", reusing the pristine tab" : ""}`, async () => {
      const driver = sessionDriver(id);
      await mount(driver, platform, async (host, fixture, pristine) => {
        const armed = await arm(host, driver, fixture, 49, ZERO);
        const opened = { ...createPhase4Document("Opened drawing"), id: "doc_opened" };
        const params = new URLSearchParams({ openDocumentText: createNativeSavePayload(opened).contents, displayName: "Opened.chemdraft" });
        window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${params}`);
        await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
        for (let turn = 0; turn < 50 && window.location.hash !== ""; turn++) await act(async () => { await Promise.resolve(); });
        expect(window.location.hash).toBe("");
        const state = readState(host);
        if (pristineTab) expect(state.tabId).toBe("initial");
        else {
          expect(state.tabId).not.toBe("initial");
          expect(host.container.querySelectorAll(".document-tab")).toHaveLength(2);
        }
        expect(tabTitle(host, state.tabId)).toBe("Opened.chemdraft");
        expect(state.document.id).toBe("doc_opened");
        expect(state.document.title).toBe("Opened drawing");
        expect(state.document.pages).toEqual(opened.pages);
        expect(state.canUndo).toBe(false);
        expect(state.canRedo).toBe(false);
        expect(state.dirty).toBe(false);
        await expectEnded(host, armed);
        if (pristineTab) {
          await fresh(host, driver, opened, 50, ZERO);
        } else {
          await host.command(activateDocumentTabCommandId("initial"));
          await expectRestored(host, armed, pristine, fixture);
          await fresh(host, driver, fixture, 50, ZERO);
        }
      });
    });
  });
});
