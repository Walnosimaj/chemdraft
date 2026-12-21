// @vitest-environment jsdom
// #655 b round 21: a CDXML drawn with ACS 1996 settings opens in that preset (`readCdxmlOpenedDocumentStyle`), and the
// preset command, with nothing selected, switches the whole drawing to Document style and back: each structure is
// rescaled about its centre to the new bond length, in one labelled undo entry that restores the exact earlier state.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Acs1996StylePreset, DocumentStylePreset, stylePresetToObjectStyle, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { MainWindow } from "./MainWindow";
import { getAssistantHistoryPort } from "./assistant/historyPort";
import { nativeStylePresetCommandId } from "./commands";
import { openNativeDocument } from "./documentWorkflow";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { acsRootSettings, pictureCdxml, pictureShapes } from "./testSupport/acsPictureShapes";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const moleculeOf = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;

function centre(molecule: MoleculeObject) {
  const xs = molecule.atoms.map((atom) => atom.x), ys = molecule.atoms.map((atom) => atom.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

function medianBondLength(molecule: MoleculeObject): number {
  const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
  const lengths = molecule.bonds.map((bond) => {
    const from = atomById.get(bond.fromAtomId)!, to = atomById.get(bond.toAtomId)!;
    return Math.hypot(to.x - from.x, to.y - from.y);
  }).sort((a, b) => a - b);
  const middle = lengths.length >> 1;
  return lengths.length % 2 ? lengths[middle]! : (lengths[middle - 1]! + lengths[middle]!) / 2;
}

describe.each(["macos", "windows"] as const)("an opened ACS 1996 CDXML switched to Document style and back (%s)", platform => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });
  async function command(commandId: string) {
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  }
  const read = () => getAssistantHistoryPort().read("initial")!;
  const status = () => container.querySelector('[role="status"]')?.textContent;
  async function show(initial: ChemDraftDocument) {
    await act(async () => root.render(<MainWindow initialDocument={initial} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialRulersVisible={false} nativePalette={false} shortcutPlatform={platform} />));
  }

  it("each way is one labelled undo entry that restores the exact earlier state", async () => {
    const { atoms, bonds } = pictureShapes["silver sulfonate"]!;
    const opened = openNativeDocument(pictureCdxml(acsRootSettings, atoms, bonds)).document!;
    expect(moleculeOf(opened).style).toEqual(stylePresetToObjectStyle(Acs1996StylePreset));

    await show(opened);
    const acs = structuredClone(read());
    await command(nativeStylePresetCommandId(DocumentStylePreset.id));
    expect(status()).toBe(`Applied ${DocumentStylePreset.name}`);
    const documentStyle = structuredClone(read());
    expect(moleculeOf(documentStyle).style).toEqual(stylePresetToObjectStyle(DocumentStylePreset));
    expect(documentStyle.styles.drawing).toEqual(DocumentStylePreset.drawing);
    expect(centre(moleculeOf(documentStyle)).x).toBeCloseTo(centre(moleculeOf(acs)).x, 9);
    expect(centre(moleculeOf(documentStyle)).y).toBeCloseTo(centre(moleculeOf(acs)).y, 9);
    await command("edit.undo");
    expect(status()).toBe(`Undid ${DocumentStylePreset.name}`);
    expect(read()).toEqual(acs);
    await command("edit.redo");
    expect(read()).toEqual(documentStyle);

    // Back to ACS 1996, with nothing selected (the Document scope), from the Document-style drawing.
    await act(async () => root.unmount());
    root = createRoot(container);
    const unselected = { ...documentStyle, selection: { ...documentStyle.selection, objectIds: [] } };
    await show(unselected);
    const before = structuredClone(read());
    await command(nativeStylePresetCommandId(Acs1996StylePreset.id));
    expect(status()).toBe(`Applied ${Acs1996StylePreset.name}`);
    const back = read();
    expect(moleculeOf(back).style).toEqual(moleculeOf(acs).style);
    expect(back.styles).toEqual(acs.styles);
    // The drawing comes back at ACS 1996's 19.2 px bonds about the same centre: the file's own coordinates scaled by
    // 19.2 px over their median bond (a projection's bonds are not all 19.2 px, so this is not the identity).
    const fixed = centre(moleculeOf(acs));
    const scale = Acs1996StylePreset.drawing.bondLengthPx / medianBondLength(moleculeOf(acs));
    moleculeOf(back).atoms.forEach((atom, index) => {
      expect(atom.x).toBeCloseTo(fixed.x + (moleculeOf(acs).atoms[index]!.x - fixed.x) * scale, 9);
      expect(atom.y).toBeCloseTo(fixed.y + (moleculeOf(acs).atoms[index]!.y - fixed.y) * scale, 9);
    });
    await command("edit.undo");
    expect(status()).toBe(`Undid ${Acs1996StylePreset.name}`);
    expect(read()).toEqual(before);
  });
});
