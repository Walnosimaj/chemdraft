// @vitest-environment jsdom
// A proposal accept that reaches a held placement press (owner decision 3b by refusal, F-undo-write-mid-drag),
// mounted, on macOS and Windows (passed in as the shortcutPlatform prop): the accept is refused before the
// host takes the proposal out of its queue. The proposal stays pending, the document, both stacks, the
// dirty flag and the selection stay as they were, the press keeps its pointer, and the status names the
// plugin. The release then commits the press as one Undo step (Escape leaves none), and a second accept
// lands the proposal as its own step.
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, TextObject } from "@chemdraft/chem-core";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { ANALYSIS_WINDOW_ACTION_EVENT } from "./plugins/panelBridge";
import { heldPressWriteRefusalMessage } from "./interaction/heldDragWrite";
import { readState, withSessionHost } from "./testSupport/sessionAssertions";
import { sessionDriver, type SessionHost } from "./testSupport/sessionDrivers";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined }));
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime(options);
    return captured.runtime;
  } };
});

const PLATFORMS = ["macos", "windows"] as const;
type Platform = typeof PLATFORMS[number];
const PLUGIN_NAME = "Held Proposal Fixture";
const LANDED = `${PLUGIN_NAME}: applied proposal`;
const REFUSED = heldPressWriteRefusalMessage(PLUGIN_NAME);
const DRIVER = "placement-bond-on-page";
const CAPTION: TextObject = { id: "held_caption", type: "text", x: 600, y: 900, width: 100, height: 20,
  rotation: 0, style: {}, text: "caption", spans: [] };

function registerProposal(host: SessionHost): string {
  let proposalId = "";
  act(() => {
    const runtime = captured.runtime!;
    runtime.registerPlugin({ id: "org.chemdraft.test.heldProposal", name: PLUGIN_NAME,
      version: "0.1.0", apiVersion: "^0.1.14", entry: "test.js", permissions: ["document.proposePatch"] });
    proposalId = runtime.host.proposePatch("org.chemdraft.test.heldProposal", { reason: "Insert caption",
      patch: { op: "addObject", pageId: host.document().pages[0]!.id, object: CAPTION } }).id;
  });
  return proposalId;
}

function pending(proposalId: string): boolean {
  return captured.runtime!.host.listProposedPatches("pending").some(candidate => candidate.id === proposalId);
}

function caption(document: ChemDraftDocument) {
  return document.pages.flatMap(page => page.objects).find(object => object.id === CAPTION.id);
}

async function accept(host: SessionHost, proposalId: string) {
  const before = host.status();
  await act(async () => {
    window.dispatchEvent(new CustomEvent(ANALYSIS_WINDOW_ACTION_EVENT, { detail: { kind: "acceptPluginProposal", proposalId } }));
  });
  for (let round = 0; round < 50 && host.status() === before; round += 1) await act(async () => { await Promise.resolve(); });
}

async function mount(platform: Platform, run: (host: SessionHost, doc0: ChemDraftDocument, proposalId: string) => Promise<void>) {
  const driver = sessionDriver(DRIVER);
  await withSessionHost({ document: driver.document(), platform, tool: driver.tool }, async host => {
    const proposalId = registerProposal(host);
    await run(host, host.document(), proposalId);
  });
}

describe.each(PLATFORMS)("a proposal accept during a held placement press on %s", platform => {
  it("is refused and stays pending; the press lands as one step, and a second accept lands", () =>
    mount(platform, async (host, doc0, proposalId) => {
      const driver = sessionDriver(DRIVER);
      const gesture = await driver.begin(host);
      const held = readState(host);
      expect(held.document).not.toBe(doc0);
      await accept(host, proposalId);
      const state = readState(host);
      expect(state.status).toBe(REFUSED);
      expect(pending(proposalId)).toBe(true);
      expect(state.document).toBe(held.document);
      expect(state.canUndo).toBe(held.canUndo);
      expect(state.canRedo).toBe(held.canRedo);
      expect(state.dirty).toBe(false);
      expect(caption(state.document)).toBeUndefined();
      expect(host.captures.owner(gesture.pointerId)).toBeDefined();

      await gesture.release();
      driver.checkRelease(host, doc0, gesture);
      const released = host.document();
      expect(pending(proposalId)).toBe(true);
      await accept(host, proposalId);
      expect(host.status()).toBe(LANDED);
      expect(pending(proposalId)).toBe(false);
      expect(caption(host.document())).toMatchObject({ text: "caption", x: 600, y: 900 });
      await host.command("edit.undo");
      expect(host.document().pages).toEqual(released.pages);
      await host.command("edit.undo");
      expect(host.document()).toEqual(doc0);
      expect(host.canUndo()).toBe(false);
    }));

  it("Escape after the refused accept leaves no Undo step, and a second accept lands", () =>
    mount(platform, async (host, doc0, proposalId) => {
      const gesture = await sessionDriver(DRIVER).begin(host);
      await accept(host, proposalId);
      expect(host.status()).toBe(REFUSED);
      expect(pending(proposalId)).toBe(true);
      expect(host.captures.owner(gesture.pointerId)).toBeDefined();
      await host.key("Escape", { code: "Escape" });
      expect(host.document()).toEqual(doc0);
      expect(host.canUndo()).toBe(false);
      expect(host.dirty()).toBe(false);
      await accept(host, proposalId);
      expect(host.status()).toBe(LANDED);
      expect(pending(proposalId)).toBe(false);
      await host.command("edit.undo");
      expect(host.document().pages).toEqual(doc0.pages);
      expect(host.canUndo()).toBe(false);
    }));
});
