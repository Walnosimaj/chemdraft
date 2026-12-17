// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatches, moleculeToMolfileV2000, nativeDrawingStyleFromObjectStyle, type ChemDraftDocument, type MoleculeObject, type Point } from "@chemdraft/chem-core";
import { createNativeTextObject, nativeAtomExternalValence, nativeAtomChargeSupportsValence, nativeAtomLabelReading, nativeBondOrderResolution, nativeLabelGroupVerdict, nativeSingleBondGraphMetadata, normalizeNativeMoleculeGeometry, tryNativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { MainWindow } from "./MainWindow";
import { createPhase4Document, insertNativeSingleBondMolecule, insertNativeTemplateMolecule, insertNativeTextObject, selectDocumentObjects } from "./documentWorkflow";
import { nativeNicknameLabels } from "./commands";
import { loadKeybindingSettings, saveKeybindingSettings } from "./keybindingSettings";
import { DOM_COMMAND_EVENT } from "./window-manager";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { ANALYSIS_WINDOW_ACTION_EVENT } from "./plugins/panelBridge";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";

const externalWrite = vi.hoisted(() => ({ object: undefined as MoleculeObject | undefined, pageId: "", proposalId: "" }));
const externalMoleculeMove = { x: 120, y: 60 };
// Use the same runtime registration path as the plugin DOM fixtures, with real permission-gated writes.
vi.mock("./plugins/registerBundledPlugins", async importOriginal => {
  const actual = await importOriginal<typeof import("./plugins/registerBundledPlugins")>();
  const { PluginManifestSchema } = await import("@chemdraft/plugin-api");
  return {
    ...actual,
    registerBundledPlugins(runtime: DesktopPluginRuntime, disabledIds?: ReadonlySet<string>) {
      const descriptors = [...actual.registerBundledPlugins(runtime, disabledIds), {
        manifest: PluginManifestSchema.parse({
          id: "org.chemdraft.test.labelHistory", name: "Label History Test", version: "1.0.0",
          apiVersion: "^0.1.6", entry: "test:label-history", permissions: ["document.write", "document.read", "document.proposePatch"],
          contributes: { commands: [
            { id: "plugin.labelHistory.insert", title: "Insert other molecule", requiredPermissions: ["document.write"], enabled: true },
            { id: "plugin.labelHistory.move", title: "Move another atom", requiredPermissions: ["document.read", "document.proposePatch"], enabled: true },
            { id: "plugin.labelHistory.moveMolecule", title: "Move whole molecule", requiredPermissions: ["document.read", "document.proposePatch"], enabled: true },
            { id: "plugin.labelHistory.recolour", title: "Recolour another atom", requiredPermissions: ["document.read", "document.proposePatch"], enabled: true }
          ] }
        }),
        options: { commandHandlers: {
          "plugin.labelHistory.insert": async (context: import("@chemdraft/plugin-api").PluginCommandContext) => context.documents.applyPatch!({
            reason: "Insert other molecule",
            patch: { op: "addObject", pageId: externalWrite.pageId, object: externalWrite.object! }
          }),
          "plugin.labelHistory.move": async (context: import("@chemdraft/plugin-api").PluginCommandContext) => {
            const document = (await context.documents.getActiveDocument())!;
            const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
            const { moveNativeMoleculeParts } = await import("./documentWorkflow");
            const moved = moveNativeMoleculeParts(document, { objectId: molecule.id, kind: "atom", atomId: molecule.atoms[2]!.id }, { x: 120, y: 60 });
            const next = moved.pages[0].objects.find((object): object is MoleculeObject => object.id === molecule.id && object.type === "molecule")!;
            const receipt = await context.documents.proposePatch({ reason: "Move another atom",
              patch: { op: "updateObject", objectId: molecule.id, changes: {
                atoms: next.atoms, x: next.x, y: next.y, width: next.width, height: next.height
              } } });
            externalWrite.proposalId = receipt.id;
          },
          "plugin.labelHistory.recolour": async (context: import("@chemdraft/plugin-api").PluginCommandContext) => {
            const document = (await context.documents.getActiveDocument())!;
            const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
            const receipt = await context.documents.proposePatch({ reason: "Recolour another atom",
              patch: { op: "updateObject", objectId: molecule.id, changes: { style: {
                ...molecule.style, atomLabelColors: { [molecule.atoms[2]!.id]: "#b3261e" }
              } } } });
            externalWrite.proposalId = receipt.id;
          },
          "plugin.labelHistory.moveMolecule": async (context: import("@chemdraft/plugin-api").PluginCommandContext) => {
            const document = (await context.documents.getActiveDocument())!;
            const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
            const { moveDocumentObjects } = await import("./documentWorkflow");
            const moved = moveDocumentObjects(document, [molecule.id], externalMoleculeMove.x, externalMoleculeMove.y);
            const next = moved.pages[0].objects.find((object): object is MoleculeObject => object.id === molecule.id && object.type === "molecule")!;
            const receipt = await context.documents.proposePatch({ reason: "Move whole molecule",
              patch: { op: "updateObject", objectId: molecule.id, changes: {
                atoms: next.atoms, x: next.x, y: next.y, width: next.width, height: next.height
              } } });
            externalWrite.proposalId = receipt.id;
          }
        } }
      }];
      actual.applyEnabledPlugins(runtime, disabledIds ?? new Set(), descriptors);
      return descriptors;
    }
  };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
function ring(template: "benzene" | "cyclohexane" = "cyclohexane") {
  const d = insertNativeTemplateMolecule(createPhase4Document("Ring labels"), { x: 300, y: 300 }, template);
  return selectDocumentObjects(d, d.pages[0].id, []);
}

describe.each(["macos", "windows"] as const)("ring label commits (%s)", platform => {
  let container: HTMLDivElement, root: Root, renderKey = 0;
  const captureNames = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
  let captureDescriptors: Array<PropertyDescriptor | undefined>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key), clear: () => storage.clear()
    });
    Object.defineProperty(navigator, "platform", { configurable: true, value: platform === "macos" ? "MacIntel" : "Win32" });
    captureDescriptors = captureNames.map(name => Object.getOwnPropertyDescriptor(HTMLElement.prototype, name));
    for (const name of captureNames) Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value: name === "hasPointerCapture" ? () => false : () => {} });
    saveKeybindingSettings({ scheme: "chemdraw" });
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
    captureNames.forEach((name, i) => {
      const descriptor = captureDescriptors[i];
      if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor); else Reflect.deleteProperty(HTMLElement.prototype, name);
    });
    Reflect.deleteProperty(navigator, "platform"); delete window.__CHEMDRAFT_AGENT__;
    window.history.replaceState(null, "", "/"); saveKeybindingSettings({ scheme: "chemdraw" });
  });
  async function mount(d = ring(), tool = "tool.atom") {
    await act(async () => root.render(createElement(MainWindow, {
      key: ++renderKey, initialDocument: d, initialActiveToolCommandId: tool, initialCrosshairsVisible: false,
      initialRulersVisible: false, initialPaletteMode: "hidden", nativePalette: true
    })));
    const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
    for (const e of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) e.getBoundingClientRect = () => rect;
    // Canvas capture checks client dimensions to exclude scrollbars; jsdom has no layout.
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    vi.spyOn(canvas, "clientWidth", "get").mockReturnValue(rect.width);
    vi.spyOn(canvas, "clientHeight", "get").mockReturnValue(rect.height);
    await act(async () => { await Promise.resolve(); });
  }
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const current = () => snapshot().document;
  const molecule = () => current().pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
  const editor = () => container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
  const status = () => container.querySelector('[role="status"]')?.textContent;
  const page = () => container.querySelector<HTMLElement>(".page")!;
  async function insertOtherMolecule() {
    const seed = insertNativeTemplateMolecule(createPhase4Document(), { x: 550, y: 400 }, "cyclohexane");
    const other = seed.pages[0].objects[0] as MoleculeObject;
    externalWrite.object = {
      ...other, id: "external_molecule",
      atoms: other.atoms.map(a => ({ ...a, id: `external_${a.id}` })),
      bonds: other.bonds.map(b => ({ ...b, id: `external_${b.id}`, fromAtomId: `external_${b.fromAtomId}`, toAtomId: `external_${b.toAtomId}` }))
    };
    externalWrite.pageId = current().pages[0].id;
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command("plugin.labelHistory.insert"); });
    const inserted = current().pages[0].objects.find(o => o.id === "external_molecule");
    expect(inserted).toEqual(externalWrite.object);
    return inserted;
  }
  const LABEL_EDIT_REFUSAL = "Label History Test: finish or cancel the label you are typing, then try again.";
  /** The plugin's insertion, run while the atom-label editor is open: refused at once, nothing written. */
  async function insertOtherMoleculeRefused() {
    await expectRefusedWhileTyping(async () => {
      const seed = insertNativeTemplateMolecule(createPhase4Document(), { x: 550, y: 400 }, "cyclohexane");
      externalWrite.object = { ...seed.pages[0].objects[0] as MoleculeObject, id: "external_molecule" };
      externalWrite.pageId = current().pages[0].id;
      await act(async () => {
        await Promise.resolve(window.__CHEMDRAFT_AGENT__!.command("plugin.labelHistory.insert")).catch(() => undefined);
      });
    });
  }
  /** Runs one of the plugin's proposal commands (move, moveMolecule, recolour) and accepts the proposal. */
  async function acceptExternalProposal(commandId: string) {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(commandId); });
    await act(async () => { window.dispatchEvent(new CustomEvent(ANALYSIS_WINDOW_ACTION_EVENT, {
      detail: { kind: "acceptPluginProposal", proposalId: externalWrite.proposalId }
    })); });
  }
  /** While the atom label is typed, another write is refused at once: the draft, its editor and history stay. */
  async function expectRefusedWhileTyping(write: () => Promise<void>) {
    const draft = current();
    const label = editor()!.value;
    const undoable = container.querySelector("[data-can-undo]")?.getAttribute("data-can-undo");
    await write();
    expect(status()).toBe(LABEL_EDIT_REFUSAL);
    expect(current()).toEqual(draft);
    expect(editor()?.value).toBe(label);
    expect(container.querySelector("[data-can-undo]")?.getAttribute("data-can-undo")).toBe(undoable);
  }
  async function command(commandId: string) {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
  }
  async function moveOtherAtom() {
    const before = molecule().atoms[2]!;
    await acceptExternalProposal("plugin.labelHistory.move");
    const moved = molecule().atoms[2]!;
    expect(moved).toMatchObject({ id: before.id, x: before.x + 120, y: before.y + 60 });
    return moved;
  }
  async function moveWholeMolecule() {
    await acceptExternalProposal("plugin.labelHistory.moveMolecule");
  }
  function expectFreshDerivedFields(object: MoleculeObject) {
    const smiles = tryNativeSingleBondGraphSmiles(object.atoms, object.bonds);
    expect(object.structureFormat).toBe("smiles");
    expect(object.structure).toBe("smiles" in smiles ? smiles.smiles : "");
    expect(object.chemistry).toEqual(nativeSingleBondGraphMetadata(object.atoms, object.bonds));
    const geometry = normalizeNativeMoleculeGeometry(object);
    for (const key of ["x", "y", "width", "height"] as const) expect(object[key]).toBe(geometry[key]);
  }
  async function pointer(type: string, point: Point, target: Element = page()) {
    await act(async () => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerdown" ? 1 : 0, clientX: point.x, clientY: point.y });
      Object.defineProperties(e, { pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true } }); target.dispatchEvent(e);
    });
  }
  async function input(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
    await act(async () => {
      const prototype = target instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(target, value);
      target.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function key(key: string, init: KeyboardEventInit = {}) {
    const target = document.activeElement ?? document.body;
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    await act(async () => { target.dispatchEvent(e); });
    if (!e.defaultPrevented && target instanceof HTMLInputElement && key.length === 1) {
      const start = target.selectionStart ?? target.value.length, end = target.selectionEnd ?? start;
      await input(target, target.value.slice(0, start) + key + target.value.slice(end));
      target.setSelectionRange(start + 1, start + 1);
    }
  }
  async function history(redo = false) {
    await key("z", { [platform === "macos" ? "metaKey" : "ctrlKey"]: true, shiftKey: redo });
  }
  async function edit(index: number, label: string, finish = "Enter") {
    const atom = molecule().atoms[index]!;
    await pointer("pointerdown", atom, container.querySelector(`[data-object-id="${molecule().id}"]`)!);
    expect(editor()).not.toBeNull();
    for (const char of label) await key(char);
    if (finish === "click") {
      await pointer("pointerdown", { x: 50, y: 50 });
      // jsdom does not implement pointer focus defaults. Supply the resulting real blur.
      const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
      await act(async () => { page().tabIndex = -1; page().focus(); }); focused.mockRestore();
    }
    else if (finish === "blur") {
      const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
      await act(async () => editor()!.blur()); focused.mockRestore();
    } else if (finish === "tool") await command("tool.select");
    else await key(finish);
  }
  function check(atoms: number, bonds: number) {
    const m = molecule(), length = nativeDrawingStyleFromObjectStyle(m.style).bondLengthPx;
    expect(m.atoms).toHaveLength(atoms); expect(m.bonds).toHaveLength(bonds);
    expect(new Set(m.atoms.map(a => a.id)).size).toBe(atoms); expect(new Set(m.bonds.map(b => b.id)).size).toBe(bonds);
    for (const [i, a] of m.atoms.entries()) {
      const reading = nativeAtomLabelReading(a.element, { bonded: true });
      if (reading.kind === "element") expect(nativeAtomChargeSupportsValence(reading.element, nativeAtomExternalValence(m, a), a.formalCharge), a.id).toBe(true);
      if (reading.kind === "group") expect(nativeLabelGroupVerdict(reading.group, nativeAtomExternalValence(m, a), a.formalCharge).valid, a.element).toBe(true);
      if (reading.kind === "heavy-hydrogen") expect(nativeAtomExternalValence(m, a)).toBeLessThanOrEqual(1);
      expect(a.x).toBeGreaterThanOrEqual(0); expect(a.x).toBeLessThanOrEqual(current().pages[0].width);
      expect(a.y).toBeGreaterThanOrEqual(0); expect(a.y).toBeLessThanOrEqual(current().pages[0].height);
      for (const b of m.atoms.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(length * 0.5 - 1e-6);
    }
  }

  it.each(["Enter", "Tab", "click", "blur", "tool"])("splits once on %s and restores the exact graph with one Undo/Redo", async finish => {
    await mount(); const before = molecule();
    await edit(0, "OMe", finish); expect(editor()).toBeNull(); check(7, 7);
    expect(molecule().atoms.slice(0, 6)).toEqual(before.atoms);
    expect(molecule().atoms[6]).toMatchObject({ element: "OMe", labelLiteral: true });
    expect(status()).toContain("Attached OMe as a substituent");
    if (finish === "Enter" || finish === "Tab") expect(snapshot().selectedNativeMoleculePart).toMatchObject({ kind: "atom", atomId: molecule().atoms[6]!.id });
    const after = molecule(); await history(); expect(molecule()).toEqual(before); await history(true); expect(molecule()).toEqual(after);
  });
  it.each(["right", "left"] as const)("an OMe substituent on the %s of cyclohexane anchors its O and extends away from the ring", async side => {
    await mount();
    const before = molecule();
    const index = before.atoms.reduce((best, atom, i) =>
      (side === "right" ? atom.x > before.atoms[best]!.x : atom.x < before.atoms[best]!.x) ? i : best, 0);
    const source = before.atoms[index]!;
    await edit(index, "OMe", "Enter");
    expect(editor()).toBeNull();
    const after = molecule(), substituent = after.atoms[6]!;
    expect(after.atoms.slice(0, 6)).toEqual(before.atoms);
    expect(after.bonds.slice(0, 6)).toEqual(before.bonds);
    expect(substituent).toMatchObject({ element: "OMe", labelLiteral: true });
    expect(after.atoms).toHaveLength(7);
    expect(after.bonds).toHaveLength(7);
    expect(after.bonds[6]).toMatchObject({ fromAtomId: source.id, toAtomId: substituent.id, order: "single" });
    const direction = side === "right" ? 1 : -1;
    expect((substituent.x - source.x) * direction).toBeGreaterThan(0);

    const text = side === "right" ? "OMe" : "MeO";
    const labels = container.querySelectorAll<SVGGElement>(`.native-atom-label[data-atom-label="${text}"]`);
    expect(labels).toHaveLength(1);
    const label = labels[0]!;
    const runs = label.querySelectorAll<SVGTextElement>(".native-atom-label-run");
    expect(Array.from(runs, run => run.textContent).join("")).toBe(text);
    expect(runs).toHaveLength(1);
    const run = runs[0]!;
    expect(run.getAttribute("text-anchor")).toBe(side === "right" ? "start" : "end");
    const glyph = nativeDrawingStyleFromObjectStyle(after.style).atomLabelFontSizePx * 0.62;
    const x = Number(run.getAttribute("x"));
    // O is the first/last glyph, spanning the new atom, with Me extending outwards.
    const oxygenLeft = side === "right" ? x : x - glyph;
    expect(oxygenLeft).toBeLessThanOrEqual(0);
    expect(oxygenLeft + glyph).toBeGreaterThanOrEqual(0);
    const textLeft = side === "right" ? x : x - text.length * glyph;
    const textRight = textLeft + text.length * glyph;
    expect(side === "right" ? textRight : -textLeft).toBeGreaterThan(glyph * 2);
    expect(label.getAttribute("transform")).toBe(`translate(${Number(substituent.x.toFixed(3))} ${Number(substituent.y.toFixed(3))})`);
    const bond = container.querySelector<SVGLineElement>(`.native-bond-line[data-bond-id="${after.bonds[6]!.id}"]`)!;
    expect(bond).not.toBeNull();
    const endX = Number(bond.getAttribute("x2"));
    // The new single bond approaches the O from the ring side, stopping before its glyph.
    expect((substituent.x - endX) * direction).toBeGreaterThanOrEqual(glyph / 2);
    expect((endX - source.x) * direction).toBeGreaterThan(0);
    await history(); expect(molecule()).toEqual(before);
    await history(true); expect(molecule()).toEqual(after);
  });
  it("Escape adds nothing, restores carbon, and creates no history", async () => {
    await mount(); const before = molecule(); await edit(0, "OMe", "Escape");
    expect(molecule()).toEqual(before); check(6, 6); await history(); expect(molecule()).toEqual(before);
  });
  it.each(["Escape", "Enter"])("%s after a plugin insertion refused mid-draft; issued again, it lands and never records the live draft", async finish => {
    await mount(); const before = molecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    await insertOtherMoleculeRefused();
    expect(editor()?.value).toBe("OMe");
    await key(finish);
    expect(editor()).toBeNull();
    expect(current().pages[0].objects).toHaveLength(1);
    if (finish === "Enter") expect(molecule().atoms[6]).toMatchObject({ element: "OMe" });
    else expect(molecule()).toEqual(before);
    const labelled = molecule();
    const other = await insertOtherMolecule();
    expect(molecule()).toEqual(labelled);
    await history();
    expect(current().pages[0].objects).toHaveLength(1);
    expect(molecule()).toEqual(labelled);
    if (finish === "Enter") {
      await history();
      expect(status()).toBe("Undid Add OMe substituent");
    }
    expect(molecule()).toEqual(before);
    if (finish === "Enter") { await history(true); expect(molecule()).toEqual(labelled); }
    await history(true);
    expect(molecule()).toEqual(labelled); // Redo of the plugin entry contains no half-typed OMe.
    expect(current().pages[0].objects[1]).toEqual(other);
  });
  it.each(["Enter", "click"])("an empty draft closed by %s restores the exact atom and adds no entry", async finish => {
    await mount(); const before = molecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    await input(editor()!, "");
    if (finish === "click") {
      await pointer("pointerdown", { x: 50, y: 50 });
      const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
      await act(async () => { page().tabIndex = -1; page().focus(); }); focused.mockRestore();
    }
    else await key(finish);
    expect(editor()).toBeNull(); expect(molecule()).toEqual(before);
    await command("edit.undo"); expect(status()).toBe("Nothing to undo");
  });
  it.each(["N", "F"])("retyping existing %s becomes literal through the ordinary relabel decision", async label => {
    const d = ring(), m = d.pages[0].objects[0] as MoleculeObject;
    await mount(applyPatches(d, [{ op: "updateObject", objectId: m.id, changes: { atoms: m.atoms.map((a, i) => i === 0 ? { ...a, element: label, warningSuppressed: true } : a) } }]));
    const before = molecule(); await edit(0, label);
    expect(molecule().atoms[0]).toMatchObject({ element: label, labelLiteral: true });
    expect(status()).toBe(`Labeled atom ${label}`);
    const after = molecule();
    await history(); expect(molecule()).toEqual(before); expect(status()).toBe("Undid Edit Atom Label");
    await history(true); expect(molecule()).toEqual(after);
  });
  it.each(["Escape", "empty", "Enter"])("%s restores imported hydrogen hints, atom flags and molecule data; another commit lands after", async finish => {
    const d = ring("benzene"), m = d.pages[0].objects[0] as MoleculeObject;
    const imported: MoleculeObject = {
      ...m, structureFormat: "molfile-v2000",
      structure: moleculeToMolfileV2000(m, { kekuleBondOrders: nativeBondOrderResolution(m.atoms, m.bonds).kekuleOrders }).contents,
      atoms: m.atoms.map((a, i) => i === 0 ? { ...a, hydrogenCount: 1, labelVisible: true, warningSuppressed: true } : a),
      bonds: m.bonds.map(b => ({ ...b, order: "aromatic" }))
    };
    // Admit an imported fixture directly: a chemistry update patch would intentionally clear H hints.
    await mount({ ...d, pages: d.pages.map(p => ({ ...p, objects: p.objects.map(o => o.id === m.id ? imported : o) })) });
    const before = molecule();
    expect(before.atoms[0]!.hydrogenCount).toBe(1);
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    expect(molecule().atoms[0]!.hydrogenCount).toBeUndefined();
    expect(molecule().structureFormat).toBe("smiles");
    // Another commit is refused while the label is typed; it lands once the edit has ended.
    await insertOtherMoleculeRefused();
    if (finish === "empty") await input(editor()!, "");
    await key(finish === "Escape" ? "Escape" : "Enter");
    expect(editor()).toBeNull();
    const other = await insertOtherMolecule();
    if (finish === "Enter") {
      expect(molecule().atoms[6]).toMatchObject({ element: "OMe" });
      await history(); expect(current().pages[0].objects).toHaveLength(1);
      await history();
    } else {
      expect(molecule()).toEqual(before);
      await history(); expect(current().pages[0].objects).toHaveLength(1);
    }
    expect(molecule()).toEqual(before);
    expect(molecule().atoms[0]!.hydrogenCount).toBe(1);
    await command("edit.undo"); expect(status()).toBe("Nothing to undo");
    if (finish === "Enter") await history(true);
    await history(true);
    expect(current().pages[0].objects[1]).toEqual(other);
  });
  it.each(["Escape", "empty", "same-label"])("%s restores the baseline; ordinary retyped C then commits as literal", async finish => {
    const d = ring(), original = d.pages[0].objects[0] as MoleculeObject;
    const imported: MoleculeObject = { ...original, structureFormat: "molfile-v2000",
      structure: moleculeToMolfileV2000(original, { kekuleBondOrders: nativeBondOrderResolution(original.atoms, original.bonds).kekuleOrders }).contents,
      atoms: original.atoms.map(atom => ({ ...atom, hydrogenCount: 2, labelVisible: true,
        warningSuppressed: true, labelOffset: { x: 1, y: 2 } })) };
    await mount({ ...d, pages: d.pages.map(p => ({ ...p, objects: [imported] })) });
    const before = molecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    // A relabel is a chemical edit of the relabeled atom only: the other ring atoms keep their
    // stated counts (owner ruling 1.2.3).
    expect(molecule().atoms.map(atom => atom.hydrogenCount)).toEqual(before.atoms.map((_, index) => index === 0 ? undefined : 2));
    if (finish !== "Escape") await input(editor()!, finish === "empty" ? "" : "C");
    await key(finish === "Escape" ? "Escape" : "Enter");
    expect(editor()).toBeNull();
    if (finish === "same-label") {
      expect(molecule().atoms[0]).toMatchObject({ element: "C", labelLiteral: true });
      // Retyping is an explicit statement by the user, even as the same element: the typed label
      // wins and atom 0's stated count goes; the other ring atoms keep theirs (master decision
      // 2026-11-22). Undo brings atom 0's count back with the rest of the baseline.
      expect(molecule().atoms.map(atom => atom.hydrogenCount)).toEqual(before.atoms.map((_, index) => index === 0 ? undefined : 2));
      expect(status()).toBe("Labeled atom C");
      await history(); expect(status()).toBe("Undid Edit Atom Label");
    }
    expect(molecule()).toEqual(before);
    await command("edit.undo"); expect(status()).toBe("Nothing to undo");
  });
  it.each(["Escape", "Enter"])("%s after a move of the same molecule refused mid-draft; accepted after, it lands with fresh derived data and clean history", async finish => {
    await mount(); const before = molecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    await expectRefusedWhileTyping(() => acceptExternalProposal("plugin.labelHistory.move"));
    await input(editor()!, "OM"); await key("e");
    await key(finish);
    expect(editor()).toBeNull();
    const labelled = molecule();
    if (finish === "Enter") {
      expect(labelled.atoms).toHaveLength(7); expect(labelled.bonds).toHaveLength(7);
      expect(labelled.atoms[6]).toMatchObject({ element: "OMe", labelLiteral: true });
    } else expect(labelled).toEqual(before);
    // Proposed and accepted once the edit has ended, the move lands on the committed molecule.
    const moved = await moveOtherAtom();
    const result = molecule();
    expect(result.atoms.filter((_, index) => index !== 2)).toEqual(labelled.atoms.filter((_, index) => index !== 2));
    expect(result.width).toBeGreaterThan(before.width);
    expectFreshDerivedFields(result);
    await history(); expect(molecule()).toEqual(labelled);
    if (finish === "Enter") { await history(); expect(molecule()).toEqual(before); }
    await command("edit.undo"); expect(status()).toBe("Nothing to undo");
    if (finish === "Enter") { await history(true); expect(molecule()).toEqual(labelled); }
    await history(true);
    expect(molecule().atoms[2]).toEqual(moved);
    expect(molecule()).toEqual(result);
    expectFreshDerivedFields(molecule());
  });
  it("Undo during a live draft and its Redo never revive the half-typed label", async () => {
    await mount(); const before = molecule();
    // The entry Undo takes back is a plugin insertion made before the label editor opened: one made
    // while it is open is refused.
    const other = await insertOtherMolecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    await insertOtherMoleculeRefused();
    await command("edit.undo:forceDocumentHistory");
    expect(editor()).toBeNull(); expect(molecule()).toEqual(before);
    expect(current().pages[0].objects).toHaveLength(1);
    await history(true); expect(molecule()).toEqual(before);
    expect(current().pages[0].objects[1]).toEqual(other);
  });
  it.each(["Escape", "Enter"])("%s after a whole-molecule move refused mid-draft; accepted after, every atom moves", async finish => {
    await mount(); const before = molecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    await expectRefusedWhileTyping(() => moveWholeMolecule());
    await key(finish);
    expect(editor()).toBeNull();
    const labelled = molecule();
    if (finish === "Enter") {
      check(7, 7);
      const substituent = labelled.atoms[6]!;
      expect(substituent).toMatchObject({ element: "OMe", labelLiteral: true });
      expect(labelled.bonds[6]).toMatchObject({ fromAtomId: before.atoms[0]!.id, toAtomId: substituent.id });
      expect(Math.hypot(substituent.x - labelled.atoms[0]!.x, substituent.y - labelled.atoms[0]!.y))
        .toBeCloseTo(nativeDrawingStyleFromObjectStyle(labelled.style).bondLengthPx);
    } else { check(6, 6); expect(labelled).toEqual(before); }
    // Proposed and accepted once the edit has ended, the move carries every atom, the substituent too.
    await moveWholeMolecule();
    const result = molecule();
    for (const [i, atom] of labelled.atoms.entries()) {
      expect(result.atoms[i]).toEqual({ ...atom, x: atom.x + externalMoleculeMove.x, y: atom.y + externalMoleculeMove.y });
    }
    expect(result.bonds).toEqual(labelled.bonds);
    expectFreshDerivedFields(result);
    await history(); expect(molecule()).toEqual(labelled);
    if (finish === "Enter") {
      await history();
      expect(status()).toBe("Undid Add OMe substituent");
      expect(molecule()).toEqual(before);
      expectFreshDerivedFields(molecule());
    }
    await command("edit.undo"); expect(status()).toBe("Nothing to undo");
    if (finish === "Enter") { await history(true); expect(molecule()).toEqual(labelled); }
    await history(true); expect(molecule()).toEqual(result);
  });
  it("previews the same attachment without adding draft atoms to history", async () => {
    await mount(); const source = molecule().atoms[0]!;
    await pointer("pointerdown", source, container.querySelector(`[data-object-id="${molecule().id}"]`)!);
    for (const char of "OMe") await key(char);
    expect(molecule().atoms).toHaveLength(6);
    expect(container.querySelector('[data-atom-count]')?.getAttribute("data-atom-count")).toBe("7");
    expect(container.querySelector('[data-bond-count]')?.getAttribute("data-bond-count")).toBe("7");
    expect(editor()?.getAttribute("data-atom-id")).toBe(source.id);
    const bondPreview = container.querySelector('.native-molecule-overlay-visual')?.innerHTML;
    await key("Enter"); check(7, 7);
    // All preview bond paths remain verbatim; only the editor's suppressed label is restored.
    const after = container.querySelector('.native-molecule-overlay-visual')?.innerHTML;
    for (const line of (bondPreview ?? "").match(/<(?:line|path)\b[^>]*>/g) ?? []) expect(after).toContain(line);
  });
  it("a direct move between editors commits each label once and preserves both Undo baselines", async () => {
    await mount(); const original = molecule();
    await pointer("pointerdown", original.atoms[0]!, container.querySelector(`[data-object-id="${original.id}"]`)!);
    for (const char of "OMe") await key(char);
    await pointer("pointerdown", original.atoms[1]!, container.querySelector(`[data-object-id="${original.id}"]`)!);
    expect(editor()).not.toBeNull(); check(7, 7);
    const first = molecule(); for (const char of "OH") await key(char);
    await key("Enter"); check(8, 8); const second = molecule();
    await history(); expect(molecule()).toEqual(first);
    await history(); expect(molecule()).toEqual(original);
    await history(true); expect(molecule()).toEqual(first);
    await history(true); expect(molecule()).toEqual(second);
  });

  async function hoverRingBond(before: MoleculeObject) {
    const bond = before.bonds[0]!;
    const near = before.atoms.find(atom => atom.id === bond.fromAtomId)!;
    const far = before.atoms.find(atom => atom.id === bond.toAtomId)!;
    await pointer("pointermove", { x: near.x + (far.x - near.x) * 0.4, y: near.y + (far.y - near.y) * 0.4 });
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId: bond.id });
    return { bond, near, far };
  }

  function expectAttachedOMe(before: MoleculeObject, atomId: string) {
    check(7, 7);
    expect(editor()).toBeNull();
    expect(snapshot().activeToolCommandId).toBe("tool.bond");
    expect(molecule().atoms.slice(0, 6)).toEqual(before.atoms);
    expect(molecule().bonds.slice(0, 6)).toEqual(before.bonds);
    const substituent = molecule().atoms[6]!;
    expect(substituent).toMatchObject({ element: "OMe", labelLiteral: true });
    const attachment = molecule().bonds[6]!;
    expect(attachment.order).toBe("single");
    expect([attachment.fromAtomId, attachment.toAtomId].sort()).toEqual([atomId, substituent.id].sort());
  }

  it("names inline ring-label attachments for Undo and Redo", async () => {
    await mount();
    const before = molecule();
    await edit(0, "OMe");
    const after = molecule();
    await history();
    expect(molecule()).toEqual(before);
    expect(status()).toBe("Undid Add OMe substituent");
    await history(true);
    expect(molecule()).toEqual(after);
    expect(status()).toBe("Redid Add OMe substituent");
  });
  it("names nickname-label hotkey attachments for Undo and Redo", async () => {
    saveKeybindingSettings({ scheme: "chemdraw" });
    await mount(ring(), "tool.bond");
    const before = molecule();
    await pointer("pointermove", before.atoms[0]!);
    await key("m");
    const after = molecule();
    await history();
    expect(molecule()).toEqual(before);
    expect(status()).toBe("Undid Add Me substituent");
    await history(true);
    expect(molecule()).toEqual(after);
    expect(status()).toBe("Redid Add Me substituent");
  });
  it("ordinary NMe relabel has the same one Undo entry as the split", async () => {
    await mount(); const before = molecule(); await edit(0, "NMe"); check(6, 6);
    expect(molecule().atoms[0]!.element).toBe("NMe");
    expect(status()).toBe("Labeled atom NMe");
    expect(status()).not.toContain("Editing atom label");
    const after = molecule();
    await history(); expect(molecule()).toEqual(before); await history(true); expect(molecule()).toEqual(after);
  });
  it("clears status when the edited atom is retyped with its existing label", async () => {
    await mount();
    await edit(0, "NMe");
    expect(status()).toBe("Labeled atom NMe");
    await edit(0, "NMe");
    expect(status()).toBe("");
  });
  it("guard fallback relabels rather than adding a fifth bond and explains why", async () => {
    let d = ring(); const m = d.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
    const a = m.atoms[0]!;
    const full = { ...m, atoms: [...m.atoms, { ...a, id: "extra1", x: a.x + 24 }, { ...a, id: "extra2", y: a.y - 24 }], bonds: [...m.bonds,
      { id: "extraB1", fromAtomId: a.id, toAtomId: "extra1", order: "single" as const },
      { id: "extraB2", fromAtomId: a.id, toAtomId: "extra2", order: "single" as const }] };
    d = applyPatches(d, [{ op: "updateObject", objectId: m.id, changes: full }]);
    await mount(d); await edit(0, "OMe");
    expect(molecule().atoms).toHaveLength(8); expect(molecule().bonds).toHaveLength(8);
    expect(status()).toContain("cannot take another bond");
  });
  it("explicit text conversion attaches, selects the new atom, and takes one Undo", async () => {
    const base = ring(), m = base.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
    const withText = insertNativeTextObject(base, m.atoms[0]!, "OMe");
    await mount(withText, "tool.select"); const before = current().pages[0].objects;
    await command("text.convertToAtomLabel"); check(7, 7); expect(current().pages[0].objects).toHaveLength(1);
    expect(snapshot().selectedNativeMoleculePart).toMatchObject({ kind: "atom", atomId: molecule().atoms[6]!.id });
    expect(status()).toContain("Attached OMe"); const after = current().pages[0].objects;
    await history(); expect(current().pages[0].objects).toEqual(before); expect(status()).toBe("Undid Add OMe substituent");
    await history(true); expect(current().pages[0].objects).toEqual(after); expect(status()).toBe("Redid Add OMe substituent");
  });
  it.each(["blur", "click", "tool", "Escape"].flatMap(finish => [
    { finish, scenario: "a ring moves onto the click", moveRing: true },
    { finish, scenario: "the text box clamps onto a ring", moveRing: false }
  ]))("finishes fresh Text-tool OMe on $finish when $scenario", async ({ finish, moveRing }) => {
    const d = ring(), m = d.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
    const atom = m.atoms[0]!;
    const point = moveRing
      ? { x: atom.x + externalMoleculeMove.x, y: atom.y + externalMoleculeMove.y }
      : { x: d.pages[0].width - 1, y: atom.y };
    if (moveRing) {
      await mount(d, "tool.text");
    } else {
      // The box clamps onto a ring atom near the page edge even though the click is in open space.
      const anchor = createNativeTextObject(d, point);
      const dx = anchor.x - atom.x;
      const shifted = normalizeNativeMoleculeGeometry({ ...m, atoms: m.atoms.map(a => ({ ...a, x: a.x + dx })) });
      await mount(applyPatches(d, [{ op: "updateObject", objectId: m.id, changes: shifted }]), "tool.text");
    }
    await pointer("pointerdown", point);
    const textEditor = container.querySelector<HTMLTextAreaElement>(".text-object-editor")!;
    expect(textEditor).not.toBeNull();
    await input(textEditor, "OMe");
    if (moveRing) {
      // A live document edit can bring the atom into reach after the Text tool has opened.
      await moveWholeMolecule();
      expect(molecule().atoms[0]).toMatchObject(point);
      expect(container.querySelector(".text-object-editor")).toBe(textEditor);
    } else {
      const anchoredAtom = molecule().atoms[0]!;
      expect(current().pages[0].objects.find(o => o.type === "text")).toMatchObject({ x: anchoredAtom.x, y: anchoredAtom.y });
    }
    const before = molecule();
    const draft = current().pages[0].objects;
    if (finish === "Escape") {
      await key("Escape");
      // Subsequent finishing paths must not re-arm the box Escape already closed.
      await command("tool.select");
      await pointer("pointerdown", { x: 50, y: 50 });
    } else if (finish === "tool") await command("tool.select");
    else if (finish === "click") {
      // Canvas capture consumes this press to finish editing, without placing a second box.
      await pointer("pointerdown", { x: 50, y: 50 });
      await pointer("pointerup", { x: 50, y: 50 });
      expect(document.activeElement).toBe(container.querySelector(".canvas-region"));
    }
    else {
      // Exercise the original blur-only finish independently of canvas capture.
      const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
      expect(document.activeElement).toBe(textEditor);
      await act(async () => textEditor.blur()); focused.mockRestore();
    }
    expect(container.querySelector(".text-object-editor")).toBeNull();
    const after = current().pages[0].objects;
    const attaches = moveRing && finish !== "Escape";
    if (attaches) {
      check(7, 7);
      expect(after).toHaveLength(1);
      expect(molecule().atoms.slice(0, 6)).toEqual(before.atoms);
      expect(molecule().bonds.slice(0, 6)).toEqual(before.bonds);
      const substituent = molecule().atoms[6]!;
      expect(substituent).toMatchObject({ element: "OMe", labelLiteral: true });
      expect(molecule().bonds[6]).toMatchObject({ fromAtomId: atom.id, toAtomId: substituent.id, order: "single" });
      expect(status()).toContain("Attached OMe");
    } else {
      expect(molecule()).toEqual(before);
      expect(after).toHaveLength(2);
      expect(after.find(o => o.type === "text")).toMatchObject({ text: "OMe" });
    }
    // A late blur cannot convert the same text twice.
    await act(async () => textEditor.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(current().pages[0].objects).toEqual(after);
    if (attaches) {
      await history();
      expect(current().pages[0].objects).toEqual(draft);
      await history(true);
      expect(current().pages[0].objects).toEqual(after);
    }
  });

  it("Save writes an open OMe draft as a substituent and keeps the edit open", async () => {
    const saved: Blob[] = [];
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL(blob: Blob) { saved.push(blob); return "blob:saved"; }
      static revokeObjectURL() {}
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await mount(); const before = molecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    const draftEditor = editor();
    await command("document.save");
    expect(editor()).toBe(draftEditor); expect(editor()?.value).toBe("OMe");
    expect(molecule().atoms).toHaveLength(6);
    expect(saved).toHaveLength(1);
    const reopened = openChemDraftPayload(await saved[0]!.text()).document!;
    const written = reopened.pages[0].objects[0] as MoleculeObject;
    expect(written.atoms.slice(0, 6)).toEqual(before.atoms);
    expect(written.atoms[6]).toMatchObject({ element: "OMe", labelLiteral: true });
    expect(written.bonds).toHaveLength(7);
    await key("Enter");
    expect(molecule()).toEqual(written);
    await history(); expect(molecule()).toEqual(before);
  });

  it.each([false, true])("an SCN ring session ending on its starting text never splits or adds history (literal=%s)", async literal => {
    const d = ring(), original = d.pages[0].objects[0] as MoleculeObject;
    const labeled = { ...original, atoms: original.atoms.map((atom, i) => i === 0
      ? { ...atom, element: "SCN", labelLiteral: literal,
        labelBondSide: { side: "left" as const, atomId: original.atoms[1]!.id } } : atom) };
    await mount({ ...d, pages: d.pages.map(p => ({ ...p, objects: [labeled] })) });
    const before = molecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    await input(editor()!, "O"); await input(editor()!, "SCN");
    expect(container.querySelector('[data-atom-count]')?.getAttribute("data-atom-count")).toBe("6");
    await key("Enter");
    expect(editor()).toBeNull(); expect(molecule()).toEqual(before);
    await command("edit.undo"); expect(status()).toBe("Nothing to undo");
  });

  it("a Text-tool press finishes OMe before placing text: Undo removes text, then the substituent", async () => {
    await mount(ring(), "tool.text"); const before = molecule();
    await pointer("pointerdown", before.atoms[0]!);
    await input(editor()!, "OMe");
    await pointer("pointerdown", { x: 600, y: 480 });
    expect(editor()).toBeNull(); check(7, 7);
    expect(current().pages[0].objects.map(o => o.type)).toEqual(["molecule", "text"]);
    const textEditor = container.querySelector<HTMLTextAreaElement>(".text-object-editor")!;
    const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await act(async () => textEditor.blur()); focused.mockRestore();
    const split = molecule();
    await history(); expect(current().pages[0].objects).toHaveLength(1);
    expect(molecule()).toEqual(split);
    await history(); expect(molecule()).toEqual(before); expect(status()).toBe("Undid Add OMe substituent");
    await history(true); expect(molecule()).toEqual(split); expect(status()).toBe("Redid Add OMe substituent");
    await history(true); expect(current().pages[0].objects.map(o => o.type)).toEqual(["molecule", "text"]);
    expect(molecule()).toEqual(split);
  });

  it("Escape after a recolour refused mid-draft; accepted after, the recolour lands with clean Undo/Redo", async () => {
    await mount(); const before = molecule();
    await pointer("pointerdown", before.atoms[0]!, container.querySelector(`[data-object-id="${before.id}"]`)!);
    for (const char of "OMe") await key(char);
    await expectRefusedWhileTyping(() => acceptExternalProposal("plugin.labelHistory.recolour"));
    await input(editor()!, "OM"); await key("e");
    await key("Escape");
    expect(editor()).toBeNull();
    expect(molecule()).toEqual(before);
    await acceptExternalProposal("plugin.labelHistory.recolour");
    expect(molecule().atoms).toEqual(before.atoms); expect(molecule().bonds).toEqual(before.bonds);
    expect(molecule().style.atomLabelColors).toEqual({ [before.atoms[2]!.id]: "#b3261e" });
    expectFreshDerivedFields(molecule());
    const recoloured = molecule();
    await history(); expect(molecule()).toEqual(before);
    await history(true); expect(molecule()).toEqual(recoloured);
  });

  it("stress: twelve ring labels, all nickname hotkeys, twenty chain edits and mixed Undo/Redo", async () => {
    const started = performance.now(); let labels = 0, hotkeys = 0, chainEdits = 0, undo = 0, redo = 0;
    for (const template of ["benzene", "cyclohexane"] as const) {
      await mount(ring(template));
      for (let i = 0; i < 6; i++) { await edit(i, "OMe"); labels++; check(7 + i, 7 + i); }
    }
    const keys = ["d", "e", "E", "F", "H", "m", "M", "N", "O", "P", "Q", "r", "x", "y", "Z", "!"];
    expect(keys).toHaveLength(nativeNicknameLabels.length);
    for (const [i, label] of nativeNicknameLabels.entries()) {
      saveKeybindingSettings({ scheme: "chemdraw" }); await mount(ring(), "tool.bond");
      expect(loadKeybindingSettings().scheme).toBe("chemdraw");
      const before = molecule(); await pointer("pointermove", before.atoms[0]!);
      expect(snapshot().hoveredNativeTarget, `${label}: hover`).toMatchObject({ kind: "atom", atomId: before.atoms[0]!.id });
      await key(keys[i]!);
      expect(molecule().atoms, `${label}: ${status()}`).toHaveLength(7);
      check(7, 7); hotkeys++; expect(molecule().atoms[6]!.element).toBe(label);
      expect(molecule().atoms[6]!.labelLiteral).not.toBe(true); expect(status()).toContain(`Attached ${label}`);
      const after = molecule(); await history(); undo++; expect(molecule()).toEqual(before);
      await history(true); redo++; expect(molecule()).toEqual(after); check(7, 7);
    }
    saveKeybindingSettings({ scheme: "chemdraw" });
    const d = createPhase4Document("Long chain"), L = 24;
    const m: MoleculeObject = { id: "chain", type: "molecule", x: 30, y: 300, width: 610, height: 12, rotation: 0, style: {}, structure: "", structureFormat: "smiles", superatoms: [], rGroups: [],
      atoms: Array.from({ length: 30 }, (_, i) => ({ id: `chainA${i}`, element: "C", formalCharge: 0, x: 30 + i * L * Math.sqrt(3) / 2, y: 300 + i % 2 * L / 2 })),
      bonds: Array.from({ length: 29 }, (_, i) => ({ id: `chainB${i}`, fromAtomId: `chainA${i}`, toAtomId: `chainA${i + 1}`, order: "single" })) };
    await mount(applyPatches(d, [{ op: "addObject", pageId: d.pages[0].id, object: m }]));
    const original = molecule();
    for (let i = 0; i < 20; i++) {
      await edit(14, "OMe"); chainEdits++; check(31, 30); const after = molecule();
      await history(); undo++; expect(molecule()).toEqual(original); check(30, 29);
      if (i % 2 === 0) { await history(true); redo++; expect(molecule()).toEqual(after); check(31, 30); await history(); undo++; check(30, 29); }
    }
    for (const label of ["NMe", "OH", "OMe", "N", "Me"]) {
      await edit(14, label); const split = ["OH", "OMe", "Me"].includes(label); check(split ? 31 : 30, split ? 30 : 29);
      const after = molecule(); await history(); undo++; expect(molecule()).toEqual(original); check(30, 29);
      await history(true); redo++; expect(molecule()).toEqual(after); await history(); undo++;
    }
    console.info(`[stress ring-label ${platform}] ringLabels=${labels} nicknameHotkeys=${hotkeys} chainEdits=${chainEdits} mixedEdits=5 undo=${undo} redo=${redo} overlaps=0 overValentSources=0 ms=${(performance.now() - started).toFixed(1)} PASS`);
  }, 120_000);
});
