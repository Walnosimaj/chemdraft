// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import { Acs1996StylePreset, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { nativeSingleBondGraphSmiles, resolveStructureTemplateName } from "@chemdraft/document-workflow-core";
import { MainWindow } from "../MainWindow";
import { getAssistantHistoryPort } from "../assistant/historyPort";
import { createPhase4Document, insertNativeBracket, insertNativeSingleBondMolecule } from "../documentWorkflow";
import { MemoryStorage } from "../testSupport/memoryStorage";
import { problemDocument, problemMolecule } from "../testSupport/atomProblemFixtures";
import { atomProblemCommandId } from "../atomProblemCommands";
import { bracketRepeatUnitStatus, createBracketCommands, toggleBracketRepeatUnit } from "../bracketCommands";
import { createTableCommands } from "../tableCommands";
import { templateInsertActions } from "../templateCommands";
import {
  createDoubleBondPositionActions, createOpenWarningsAction, moleculeBondStereoCommandId, nativeStylePresetActions,
  nativeStylePresetCommandId, pageCustomSizeAction, pageOrientationActions, pageSizeActions,
  toolbarCustomizationActions, viewActions
} from "../commands";
import { NO_OPEN_WARNINGS_REASON, TOGGLE_OPEN_WARNINGS_COMMAND_ID } from "../openWarnings";
import { DOM_COMMAND_EVENT } from "../window-manager";

type Bindings = ReadonlyMap<string, { spec: Record<string, unknown> & { id: string }; run: () => void | Promise<void> }>;
const captured = vi.hoisted(() => ({ maps: [] as ReadonlyMap<string, { spec: Record<string, unknown> & { id: string };
  run: () => void | Promise<void> }>[] }));

vi.mock("../rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
// The rulers are switched on by view.toggleRulers below, and the real ruler needs a canvas.
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
// The real registrar still runs; only the maps it is handed are kept.
vi.mock("./coreCommandRegistrar", async importOriginal => {
  const actual = await importOriginal<typeof import("./coreCommandRegistrar")>();
  return { ...actual,
    createCoreCommandRegistrar: (...args: Parameters<typeof actual.createCoreCommandRegistrar>) => {
      const sync = actual.createCoreCommandRegistrar(...args);
      return (bindings: Parameters<typeof sync>[0]) => { captured.maps.push(bindings as never); sync(bindings); };
    } };
});
vi.mock("../window-manager", async original => ({
  ...await original<typeof import("../window-manager")>(),
  loadDocumentSession: async () => undefined,
  saveDocumentSession: async () => undefined
}));
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

type Platform = "macos" | "windows" | "linux";
const NAVIGATOR_PLATFORM: Record<Platform, string> = { macos: "MacIntel", windows: "Win32", linux: "Linux x86_64" };
const PLATFORMS: Platform[] = ["macos", "windows", "linux"];

const KEYBOARD_PREFERENCES_SPEC = { id: "view.openKeyboardPreferences", title: "Keyboard Preferences", icon: "inspector", source: "core" };

describe("core command blocks", () => {
  let root: Root, container: HTMLDivElement;
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    captured.maps = [];
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
    Element.prototype.hasPointerCapture ??= () => false;
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  const canUndo = () => container.querySelector<HTMLElement>("main")!.dataset.canUndo;
  const status = () => container.querySelector("[data-status-message]")?.textContent;
  /** Whether the initial tab shows its Unsaved changes marker. */
  const dirty = () => container.querySelector('[data-document-tab-id="initial"] [aria-label="Unsaved changes"]') !== null;
  const present = () => getAssistantHistoryPort().read("initial")!;
  const live = (): Bindings => captured.maps.at(-1)!;
  /** Lets effects and microtasks run until the registrar stops receiving new maps. */
  async function settle() {
    let seen = -1;
    for (let round = 0; round < 20 && seen !== captured.maps.length; round += 1) {
      seen = captured.maps.length;
      await act(async () => { await Promise.resolve(); });
    }
  }
  async function mount(document: ChemDraftDocument, platform: Platform) {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(NAVIGATOR_PLATFORM[platform]);
    await act(async () => root.render(<MainWindow initialDocument={document} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialRulersVisible={false} initialCrosshairsVisible={false}
      nativePalette={false} shortcutPlatform={platform} />));
    await settle();
  }
  /** Unmounts the window and mounts a fresh one on the same container. */
  async function remount(document: ChemDraftDocument, platform: Platform) {
    await act(async () => root.unmount());
    captured.maps = [];
    root = createRoot(container);
    await mount(document, platform);
  }
  /** Dispatches a command the way the menus do: a DOM event, answered by the dispatcher or the registry. */
  async function command(commandId: string) {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
    await settle();
  }
  /** Runs the handler in the live registry map directly, for ids the dispatcher never lets through. */
  async function run(commandId: string) {
    await act(async () => { await live().get(commandId)!.run(); });
  }
  const smiles = (molecule: MoleculeObject) =>
    Molecule.fromSmiles(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds)).toIsomericSmiles();
  const molecules = (document: ChemDraftDocument) =>
    document.pages.flatMap(page => page.objects).filter((object): object is MoleculeObject => object.type === "molecule");
  const blocksDocument = () => createPhase4Document("Blocks");
  /** Asserts the state before a first write: nothing to undo and no Unsaved changes marker. */
  function expectClean() { expect(canUndo()).toBe("false"); expect(dirty()).toBe(false); }
  function expectWritten() { expect(canUndo()).toBe("true"); expect(dirty()).toBe(true); }

  describe.each(PLATFORMS)("web build (%s)", platform => {
    it("atom problems: a registered fix command changes the atom, has one undo entry, and leaves and re-enters the live map", async () => {
      const document = problemDocument(problemMolecule("S", ["O", "C"], ["double", "single"]));
      const target = { objectId: "problem_molecule", atomId: "a0" };
      const fixId = atomProblemCommandId(target, "hydrogens");
      await mount(document, platform);
      const before = molecules(present())[0]!;
      expectClean();
      expect(live().has(fixId)).toBe(true);

      await command(fixId);
      await vi.waitFor(() => expect(status()).toBe('Explicit hydrogens set to 1 for "S"'));
      await settle();
      const fixed = molecules(present())[0]!;
      expect(smiles(fixed)).toBe(Molecule.fromSmiles("C[SH]=O").toIsomericSmiles());
      expectWritten();
      // The problem is gone, so its fix command is no longer registered.
      expect(live().has(fixId)).toBe(false);

      await command("edit.undo");
      expect(status()).toBe("Undid Set explicit hydrogens to 1");
      expect(molecules(present())[0]!.atoms).toEqual(before.atoms);
      expect(canUndo()).toBe("false");
      expect(dirty()).toBe(true);
      expect(live().has(fixId)).toBe(true);

      // The open command needs the dialog host, which exists on desktop only.
      await command(atomProblemCommandId(target));
      await vi.waitFor(() => expect(status()).toBe("Atom problem could not open: the native dialog host is unavailable."));
    });

    it("tables: the dispatcher inserts a table, a registered command adds a row below, and Undo removes only the row", async () => {
      await mount(blocksDocument(), platform);
      expectClean();
      await command("table.insert.r6c7h1");
      expectWritten();
      const inserted = present().pages[0]!.objects[0]!;
      expect(inserted.type).toBe("table");
      expect(present().selection.objectIds).toEqual([inserted.id]);

      await command("table.row.insertBelow");
      await vi.waitFor(() => expect(status()).toBe("Insert row"));
      const table = present().pages[0]!.objects[0]!;
      if (table.type !== "table") throw new Error("Expected a table");
      expect(table.rows).toHaveLength(7);
      expectWritten();

      await command("edit.undo");
      expect(status()).toBe("Undid Insert row");
      const undone = present().pages[0]!.objects[0]!;
      if (undone.type !== "table") throw new Error("Expected a table");
      expect(undone.rows).toHaveLength(6);
      // The table insert stays below the undone row.
      expect(canUndo()).toBe("true");
      expect(dirty()).toBe(true);

      await remount(blocksDocument(), platform);
      await command("table.insertDialog");
      await vi.waitFor(() => expect(status()).toBe("Insert Table could not open: the dialog host is unavailable."));
    });

    it("template insert: a registered template command inserts one selected molecule and Undo empties the page", async () => {
      const template = resolveStructureTemplateName("18-crown-6")!;
      await mount(blocksDocument(), platform);
      expectClean();
      await command(`template.insert.${template.id}`);
      await vi.waitFor(() => expect(molecules(present())).toHaveLength(1));
      const inserted = molecules(present())[0]!;
      expect(inserted.style.source).toBe(`structure-template:${template.id}`);
      expect(present().selection.objectIds).toEqual([inserted.id]);
      expectWritten();

      await command("edit.undo");
      expect(status()).toBe(`Undid Insert ${template.name}`);
      expect(present().pages[0]!.objects).toEqual([]);
      expect(canUndo()).toBe("false");
      expect(dirty()).toBe(true);
    });

    it("style presets: applying a preset sets its id on the molecule, keeps the chemistry, and Undo restores the molecule", async () => {
      const document = insertNativeSingleBondMolecule(blocksDocument(), { x: 200, y: 200 });
      await mount(document, platform);
      const before = structuredClone(present());
      const beforeMolecule = molecules(before)[0]!;
      expectClean();

      await command(nativeStylePresetCommandId(Acs1996StylePreset.id));
      await vi.waitFor(() => expect(status()).toBe(`Applied ${Acs1996StylePreset.name}`));
      const after = molecules(present())[0]!;
      expect(after.style.stylePresetId).toBe(Acs1996StylePreset.id);
      expect(after.atoms.map(atom => [atom.element, atom.formalCharge])).toEqual(beforeMolecule.atoms.map(atom => [atom.element, atom.formalCharge]));
      expect(after.bonds.map(bond => bond.order)).toEqual(beforeMolecule.bonds.map(bond => bond.order));
      expect(smiles(after)).toBe(smiles(beforeMolecule));
      expectWritten();

      await command(nativeStylePresetCommandId(Acs1996StylePreset.id));
      await vi.waitFor(() => expect(status()).toBe(`${Acs1996StylePreset.name} already matches`));

      await command("edit.undo");
      expect(status()).toBe(`Undid ${Acs1996StylePreset.name}`);
      expect(present()).toEqual(before);
      expect(canUndo()).toBe("false");
      expect(dirty()).toBe(true);
    });

    it("inspector bond: a bond-stereo dispatch fails with its disabled reason, and the double-bond handler says to select a bond", async () => {
      await mount(blocksDocument(), platform);
      const before = structuredClone(present());
      const stereoId = moleculeBondStereoCommandId("either");
      expect(live().get(stereoId)!.spec.enabled).toBe(false);
      expect(live().get(stereoId)!.spec.disabledReason).toBe("Select one double bond");

      await command(stereoId);
      await vi.waitFor(() => expect(status()).toBe("Command failed: Select one double bond"));
      expect(present()).toEqual(before);

      // The dispatcher answers every Drawn Structure Settings id except the bond-stereo ones itself
      // (`applyMoleculeInspectorCommand`, called from `invokeUnmeasured`, MainWindow.tsx ~15368), so a dispatch of
      // this id never reaches the registered handler: it is run through the captured binding.
      await run("molecule.structure.doubleBondPosition:center");
      expect(status()).toBe("Select a double bond");
      expect(present()).toEqual(before);
      expectClean();
    });

    it("brackets: the label command opens the editor, and the repeat-unit command flips the closing bracket and Undo restores it", async () => {
      const labeled = toggleBracketRepeatUnit(insertNativeBracket(createPhase4Document("Label"), { x: 100, y: 100 }, "round", { x: 260, y: 200 }));
      await mount(labeled, platform);
      expect(container.querySelector("[data-bracket-label-editor]")).toBeNull();
      await command("bracket.label.edit");
      expect(container.querySelector("[data-bracket-label-editor]")).not.toBeNull();

      const closing = (document: ChemDraftDocument) => document.pages[0]!.objects
        .find(object => object.type === "bracket" && object.side === "close") as Extract<ChemDraftDocument["pages"][0]["objects"][0], { type: "bracket" }>;
      await remount(labeled, platform);
      const before = structuredClone(present());
      expectClean();
      await command("bracket.repeatUnit.toggle");
      await vi.waitFor(() => expect(status()).toBe(bracketRepeatUnitStatus(present())));
      expect(closing(present()).repeatUnit).toBe(!closing(before).repeatUnit);
      expectWritten();

      await command("edit.undo");
      expect(closing(present()).repeatUnit).toBe(closing(before).repeatUnit);
      expect(present()).toEqual(before);
      expect(canUndo()).toBe("false");
      expect(dirty()).toBe(true);
    });

    it("view and keyboard preferences: toggles flip the canvas classes, and the preference commands open a browser window", async () => {
      await mount(blocksDocument(), platform);
      const region = () => container.querySelector(".canvas-region")!;
      const page = () => container.querySelector(".page")!;
      expect(region().classList.contains("rulers-visible")).toBe(false);
      await command("view.toggleRulers");
      expect(region().classList.contains("rulers-visible")).toBe(true);
      await command("view.toggleRulers");
      expect(region().classList.contains("rulers-visible")).toBe(false);

      expect(page().classList.contains("crosshairs-hidden")).toBe(true);
      await command("view.toggleCrosshairs");
      expect(page().classList.contains("crosshairs-visible")).toBe(true);
      await command("view.toggleCrosshairs");
      expect(page().classList.contains("crosshairs-hidden")).toBe(true);

      const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
      await command("view.togglePreferences");
      expect(status()).toBe("Preferences opened in browser");
      open.mockReturnValue(null);
      await command("view.openKeyboardPreferences");
      expect(status()).toBe("Preferences pop-up blocked");
      expect(String(open.mock.calls.at(-1)![0]).endsWith("#keyboard")).toBe(true);
      expectClean();
    });

    it("page: size and orientation commands change the page and Undo restores the document, and the custom size command opens its form", async () => {
      await mount(blocksDocument(), platform);
      const before = structuredClone(present());
      const size = (document: ChemDraftDocument) => ({ width: document.pages[0]!.width, height: document.pages[0]!.height });
      expectClean();
      await command("page.setSize.a4");
      await vi.waitFor(() => expect(status()).toContain("Page size: A4"));
      expect(size(present())).not.toEqual(size(before));
      expectWritten();

      await command("edit.undo");
      expect(present()).toEqual(before);
      expect(canUndo()).toBe("false");
      expect(dirty()).toBe(true);

      await command("page.setOrientation.landscape");
      await vi.waitFor(() => expect(status()).toBe("Page orientation: Landscape"));
      expect(size(present()).width).toBeGreaterThan(size(present()).height);
      expectWritten();

      await command("page.setSizeCustom");
      expect(container.querySelector(".cd-page-size-web-fallback")).not.toBeNull();
    });

    it("toolbar customization: the placeholder handlers set a status, and the dispatcher opens the dialog without one", async () => {
      await mount(blocksDocument(), platform);
      // The dispatcher answers both ids itself (`invokeUnmeasured`: view.customizeToolbars at MainWindow.tsx ~15334,
      // view.customizeMainToolbar at ~15339, before the registry fallthrough at ~15565), so the registered handlers
      // are unreachable placeholders and are run through the captured binding.
      await run("view.customizeToolbars");
      expect(status()).toBe("Toolbar customization UI is not implemented yet");
      await run("view.customizeMainToolbar");
      expect(status()).toBe("Toolbar customization UI is not implemented yet");

      expect(container.querySelector(".customize-toolbars-dialog")).toBeNull();
      await command("view.customizeToolbars");
      expect(container.querySelector(".customize-toolbars-dialog")).not.toBeNull();
      expect(container.querySelector('.customize-toolbars-dialog[role="dialog"]')).not.toBeNull();
      expect(status()).toBe("Toolbar customization UI is not implemented yet");
      expectClean();
    });

    it("open warnings: the toggle says the document has none", async () => {
      await mount(blocksDocument(), platform);
      await command(TOGGLE_OPEN_WARNINGS_COMMAND_ID);
      expect(status()).toBe(NO_OPEN_WARNINGS_REASON);
      expectClean();
    });

    it("registers the specs the exported creators give, for the empty document", async () => {
      const document = blocksDocument();
      await mount(document, platform);
      const specs = [
        ...createTableCommands(document), ...nativeStylePresetActions, ...createBracketCommands(document), ...templateInsertActions,
        ...createDoubleBondPositionActions(0), ...viewActions, ...pageSizeActions, ...pageOrientationActions,
        pageCustomSizeAction, ...toolbarCustomizationActions, createOpenWarningsAction({ hasOpenWarnings: false })
      ];
      expect(specs.length).toBeGreaterThan(0);
      for (const spec of specs) expect(live().get(spec.id)?.spec, spec.id).toEqual(spec);
      expect(live().get(KEYBOARD_PREFERENCES_SPEC.id)?.spec).toEqual(KEYBOARD_PREFERENCES_SPEC);
    });
  });
});
