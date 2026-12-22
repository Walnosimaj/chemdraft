// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { depictSmiles2D, ensureOclResources } from "@chemdraft/ocl-adapter";
import { activateDocumentTabCommandId } from "./commands";
import * as clipboard from "./clipboard";
import * as depictionClient from "./depiction2d/client";
import { createPhase4Document } from "./documentWorkflow";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { withSessionHost } from "./testSupport/sessionAssertions";
import type { SessionHost } from "./testSupport/sessionDrivers";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));

const CANCELED = "Paste canceled: you changed tabs. Paste again.";
const PROGRESS = /Drawing the pasted SMILES|Parsing SMILES list/;
// Allow time for the initial RDKit load in CI.
const WAIT_FOR_TIMEOUT = 10_000;
type DepictionResult = Awaited<ReturnType<typeof depictionClient.depictSmilesOffThread>>;
type TabState = { document: ChemDraftDocument; canUndo: boolean; canRedo: boolean };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function depiction(smiles: string): DepictionResult {
  return { depiction: depictSmiles2D(smiles), stereoCount: 0 };
}

function delayDepiction() {
  const pending = deferred<DepictionResult>();
  vi.spyOn(depictionClient, "depictSmilesOffThread")
    .mockImplementation(async smiles => depiction(smiles))
    .mockReturnValueOnce(pending.promise);
  return pending;
}

beforeAll(async () => {
  installDomRdkitLoader();
  await ensureOclResources();
}, 20_000);

afterEach(() => vi.restoreAllMocks());

function tabState(host: SessionHost): TabState {
  return { document: host.document(), canUndo: host.canUndo(), canRedo: host.canRedo() };
}

async function expectTab(host: SessionHost, id: string, expected: TabState) {
  if (host.activeTabId() !== id) await host.command(activateDocumentTabCommandId(id));
  expect(host.document()).toBe(expected.document);
  expect(host.canUndo()).toBe(expected.canUndo);
  expect(host.canRedo()).toBe(expected.canRedo);
}

async function dispatchPaste(text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { types: ["text/plain"], getData: (type: string) => type === "text/plain" ? text : "" }
  });
  await act(async () => { window.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
}

async function startPaste(host: SessionHost, text: string, menu = false) {
  if (menu) {
    vi.spyOn(clipboard, "readClipboardPayload").mockResolvedValueOnce({
      types: ["text/plain"], textItems: [{ type: "text/plain", text }]
    });
    await host.command("clipboard.paste");
  } else await dispatchPaste(text);
  await vi.waitFor(() => expect(depictionClient.depictSmilesOffThread).toHaveBeenCalled(), { timeout: WAIT_FOR_TIMEOUT });
}

async function clickTab(host: SessionHost, id: string) {
  const tab = host.container.querySelector<HTMLElement>(
    `.document-tab[data-document-tab-id="${id}"] [role="tab"]`);
  expect(tab).not.toBeNull();
  await act(async () => { tab!.click(); });
  expect(host.activeTabId()).toBe(id);
}

async function finishCanceledPaste(host: SessionHost, initial: TabState, otherId: string, other: TabState) {
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    expect(host.status()).toBe(CANCELED);
  }, { timeout: WAIT_FOR_TIMEOUT });
  await expectTab(host, "initial", initial);
  // The tab where the paste started shows the cancel, never its progress text saved at the switch.
  expect(host.status()).toBe(CANCELED);
  await expectTab(host, otherId, other);
  expect(host.status()).not.toMatch(PROGRESS);
}

async function mount(run: (host: SessionHost) => Promise<void>) {
  await withSessionHost({ document: createPhase4Document("Paste tab change"), platform: "windows" }, run);
}

describe("paste after a document tab change", () => {
  it("cancels a single SMILES when Ctrl+N opens a tab before depiction resolves", async () => {
    await mount(async host => {
      const initial = tabState(host);
      const pending = delayDepiction();
      await startPaste(host, "CCO");
      await host.commandKey("n");
      const otherId = host.activeTabId();
      expect(otherId).not.toBe("initial");
      const other = tabState(host);

      await act(async () => { pending.resolve(depiction("CCO")); await pending.promise; });
      await finishCanceledPaste(host, initial, otherId, other);
    });
  }, 40_000);

  it("cancels a single SMILES after clicking an existing tab", async () => {
    await mount(async host => {
      await host.command("document.new");
      const otherId = host.activeTabId();
      const other = tabState(host);
      await clickTab(host, "initial");
      const initial = tabState(host);
      const pending = delayDepiction();
      await startPaste(host, "CCO");
      await clickTab(host, otherId);

      await act(async () => { pending.resolve(depiction("CCO")); await pending.promise; });
      await finishCanceledPaste(host, initial, otherId, other);
    });
  }, 40_000);

  it("pastes normally after returning to the original tab before depiction resolves", async () => {
    await mount(async host => {
      const initial = tabState(host);
      await host.command("document.new");
      const otherId = host.activeTabId();
      const other = tabState(host);
      await clickTab(host, "initial");
      const pending = delayDepiction();
      await startPaste(host, "CCO");
      await clickTab(host, otherId);
      await clickTab(host, "initial");

      await act(async () => { pending.resolve(depiction("CCO")); await pending.promise; });
      await vi.waitFor(async () => {
        await act(async () => { await Promise.resolve(); });
        expect(host.status()).toContain("Pasted SMILES structure");
      }, { timeout: WAIT_FOR_TIMEOUT });
      expect(host.document().pages[0]!.objects.filter(object => object.type === "molecule")).toHaveLength(1);
      expect(host.canUndo()).toBe(true);
      await expectTab(host, otherId, other);
      await host.command(activateDocumentTabCommandId("initial"));
      await host.command("edit.undo");
      expect(host.document()).toEqual(initial.document);
    });
  }, 40_000);

  it("does not paste the text fallback into another tab", async () => {
    await mount(async host => {
      const initial = tabState(host);
      const pending = delayDepiction();
      await startPaste(host, "CCO");
      await host.command("document.new");
      const otherId = host.activeTabId();
      const other = tabState(host);

      await act(async () => {
        pending.reject(Object.assign(new Error("test SMILES refusal"), { smilesChemistryRefusal: true }));
        await Promise.resolve();
      });
      await finishCanceledPaste(host, initial, otherId, other);
      for (const document of [initial.document, other.document]) {
        expect(document.pages[0]!.objects.filter(object => object.type === "text")).toHaveLength(0);
      }
    });
  }, 40_000);

  it("cancels a SMILES list started by menu Paste without adding an Undo entry", async () => {
    await mount(async host => {
      const initial = tabState(host);
      const pending = delayDepiction();
      await startPaste(host, "CCO\nCCN", true);
      await host.command("document.new");
      const otherId = host.activeTabId();
      const other = tabState(host);

      await act(async () => { pending.resolve(depiction("CCO")); await pending.promise; });
      await finishCanceledPaste(host, initial, otherId, other);
    });
  }, 40_000);

  it("keeps a newer paste's status when a SMILES list canceled by a tab change finishes later", async () => {
    await mount(async host => {
      const pending = delayDepiction();
      await startPaste(host, "CCO\nCCN", true);
      await host.command("document.new");
      await dispatchPaste("CCC");
      await vi.waitFor(async () => {
        await act(async () => { await Promise.resolve(); });
        expect(host.status()).toContain("Pasted SMILES structure");
      }, { timeout: WAIT_FOR_TIMEOUT });
      const pasted = host.status();

      await act(async () => { pending.resolve(depiction("CCO")); await pending.promise; });
      for (let tick = 0; tick < 20; tick += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(host.status()).toBe(pasted);
      expect(host.document().pages[0]!.objects.filter(object => object.type === "molecule")).toHaveLength(1);
      await host.command(activateDocumentTabCommandId("initial"));
      expect(host.status()).toBe(CANCELED);
    });
  }, 40_000);
});
