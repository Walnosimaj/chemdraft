// @vitest-environment jsdom
// Escape in the atom label editor on an older file whose charge mark lies beside an atom but is tied to
// none. Each keystroke's preview attaches the stray mark (commit normalization); Escape must put back
// the document the edit started on, untouched, when nothing but the edit's own keys wrote since.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import {
  applyPatches,
  moleculeToMolfileV2000,
  type ChemDraftDocument,
  type ElectronMarkObject,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import * as workflow from "./documentWorkflow";
import { dropMark, dropMolecule, electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";
import { mountSessionHost, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";

const native = vi.hoisted(() => ({ desktop: false, session: undefined as unknown }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => native.desktop,
  loadDocumentSession: async () => native.session,
  saveDocumentSession: async () => {},
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SIGN_CENTER = { x: 272, y: 208 };

type LegacyOptions = { graphic?: "line" | "arrow" | "rectangle"; selection?: "molecule" | "graphic" | "none"; smallPage?: boolean };

function legacyFile(options: LegacyOptions = {}) {
  const fixture = electronMarkDropFixture({ kind: "charge", charge: 1 });
  const plus = dropMark(fixture.document);
  const detached = workflow.normalizeCommittedDocument(
    workflow.moveDocumentObject(fixture.document, plus.id, { x: 560, y: 110 })
  );
  const molecule = dropMolecule(detached);
  const withGraphic = options.graphic
    ? workflow.insertNativeArtGraphicObject(detached, options.graphic === "arrow" ? { x: 250, y: 240 } : { x: 440, y: 390 },
      options.graphic === "arrow" ? "tool.art.reactionArrow" : options.graphic === "rectangle" ? "tool.art.rect" : "tool.art.line")
    : detached;
  const sized = options.smallPage
    ? workflow.setDocumentCustomPageSize(withGraphic, { width: 420, height: 340, unit: "css-px" })
    : withGraphic;
  const graphic = sized.pages[0]!.objects.find(object => object.type === "graphic");
  const sign = dropMark(sized);
  const selectedId = options.selection === "none" ? undefined : options.selection === "graphic" ? graphic?.id : molecule.id;
  const changes: Partial<ElectronMarkObject> = {
    x: SIGN_CENTER.x - sign.width / 2,
    y: SIGN_CENTER.y - sign.height / 2,
    anchor: { kind: "point", point: SIGN_CENTER },
    atomAssociation: undefined
  };
  const document = applyPatches(sized, [
    { op: "updateObject", objectId: plus.id, changes },
    { op: "setSelection", pageId: sized.pages[0]!.id, objectIds: selectedId ? [selectedId] : [] }
  ], { now: phase4Timestamp });
  return {
    document,
    moleculeId: molecule.id,
    oxygenId: fixture.carbonylOxygen.id,
    contents: workflow.createNativeSavePayload(document).contents
  };
}

type LegacyFile = ReturnType<typeof legacyFile>;

function molecule(document: ChemDraftDocument, id: string): MoleculeObject {
  const found = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === id);
  if (!found) throw new Error(`Missing molecule ${id}`);
  return found;
}

function canonicalSmiles(object: MoleculeObject): string {
  const molfile = moleculeToMolfileV2000(object, { kekuleBondOrders: new Map() }).contents;
  return Molecule.fromMolfile(molfile).toIsomericSmiles();
}

function chemistry(document: ChemDraftDocument, file: LegacyFile) {
  const object = molecule(document, file.moleculeId);
  return {
    formalCharges: Object.fromEntries(object.atoms.map(atom => [atom.id, atom.formalCharge])),
    canonicalSmiles: canonicalSmiles(object)
  };
}

async function baseline(host: SessionHost, file: LegacyFile) {
  const stacks = await host.historyStacks();
  return {
    document: host.document(),
    chemistry: chemistry(host.document(), file),
    canUndo: host.canUndo(),
    canRedo: host.canRedo(),
    dirty: host.dirty(),
    stacks
  };
}

type Baseline = Awaited<ReturnType<typeof baseline>>;

function expectCurrentChemistryAndHistory(host: SessionHost, file: LegacyFile, before: Baseline) {
  expect(chemistry(host.document(), file)).toEqual(before.chemistry);
  expect({ canUndo: host.canUndo(), canRedo: host.canRedo(), dirty: host.dirty() }).toEqual({
    canUndo: before.canUndo, canRedo: before.canRedo, dirty: before.dirty
  });
}

async function expectHistoryAndChemistryUnchanged(host: SessionHost, file: LegacyFile, before: Baseline) {
  expectCurrentChemistryAndHistory(host, file, before);
  expect(await host.historyStacks({ past: before.stacks.past.length, future: before.stacks.future.length }))
    .toEqual(before.stacks);
  expectCurrentChemistryAndHistory(host, file, before);
}



async function waitUntil(condition: () => boolean, label: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function filePath(platform: SessionPlatform, displayName: string) {
  return platform === "windows" ? `C:\\Users\\tester\\${displayName}` : `/Users/tester/${displayName}`;
}

async function openFile(host: SessionHost, platform: SessionPlatform, file: LegacyFile, displayName: string) {
  const path = filePath(platform, displayName);
  const params = new URLSearchParams({ openDocumentText: file.contents, path, displayName });
  window.history.replaceState(null, "", `/?agentBridge=1#${params.toString()}`);
  await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await waitUntil(() => host.snapshot().file.path === path
    && host.document().pages[0]!.objects.some(object => object.id === file.moleculeId), `open ${displayName}`);
}

async function withOpenedFile<T>(
  platform: SessionPlatform,
  options: LegacyOptions,
  body: (host: SessionHost, file: LegacyFile) => Promise<T>
): Promise<T> {
  native.desktop = false;
  native.session = undefined;
  const file = legacyFile(options);
  const host = await mountSessionHost({
    document: workflow.createPhase4Document("Start"), platform, nativePalette: false
  });
  try {
    await openFile(host, platform, file, `legacy-${platform}.chemdraft`);
    return await body(host, file);
  } finally {
    await host.dispose();
  }
}

function marks(document: ChemDraftDocument) {
  return document.pages[0]!.objects
    .filter((object): object is ElectronMarkObject => object.type === "electron-mark")
    .map(mark => ({ id: mark.id, x: mark.x, y: mark.y, anchor: mark.anchor, atomAssociation: mark.atomAssociation }));
}

function openChemDraftDocument(contents: string): ChemDraftDocument {
  return openChemDraftPayload(contents).document!;
}

function saved(document: ChemDraftDocument) {
  return workflow.createNativeSavePayload(document).contents;
}

const editorElement = (host: SessionHost) => host.container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');

async function openLabelEditor(host: SessionHost, file: LegacyFile, pointerId: number) {
  const object = molecule(host.document(), file.moleculeId);
  await host.command("tool.text");
  await host.pointer(host.objectElement(object.id), "pointerdown", object.atoms[0]!, pointerId);
  expect(editorElement(host)).not.toBeNull();
  return object.atoms[0]!.id;
}

async function typeLabel(host: SessionHost, text: string) {
  const editor = editorElement(host)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(editor, text);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function atom(document: ChemDraftDocument, file: LegacyFile, atomId: string) {
  return molecule(document, file.moleculeId).atoms.find(candidate => candidate.id === atomId)!;
}

describe.each(["macos", "windows"] as const)("atom-label Escape restores the start document (%s)", platform => {
  afterEach(() => {
    native.desktop = false;
    native.session = undefined;
  });

  it("Escape after typing puts the opened document back exactly, with no history and an unchanged Save", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      expect(before.chemistry.formalCharges[file.oxygenId]).toBe(0);
      await openLabelEditor(host, file, 42);
      await typeLabel(host, "N");
      // The keystroke's preview is normalized: the stray mark now charges the oxygen.
      expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(1);
      expect(marks(before.document).length).toBeGreaterThan(0);
      expect(marks(host.document())).not.toEqual(marks(before.document));

      await host.key("Escape", { code: "Escape" });
      expect(editorElement(host)).toBeNull();
      expect(host.status()).toBe("Atom label unchanged");
      expect(workflow.documentContentMatchesExceptSelection(before.document, host.document())).toBe(true);
      expect(host.document().selection).toEqual(before.document.selection);
      expect(chemistry(host.document(), file)).toEqual(before.chemistry);
      expect(marks(host.document())).toEqual(marks(before.document));
      expect(saved(host.document())).toBe(saved(before.document));
      await expectHistoryAndChemistryUnchanged(host, file, before);
      expect(marks(host.document())).toEqual(marks(before.document));
      expect(saved(host.document())).toBe(saved(before.document));
    });
  });

  it("Escape after several keystrokes still restores the opened document", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      await openLabelEditor(host, file, 43);
      await typeLabel(host, "N");
      await typeLabel(host, "NH");
      await typeLabel(host, "N");
      await host.key("Escape", { code: "Escape" });
      expect(editorElement(host)).toBeNull();
      expect(chemistry(host.document(), file)).toEqual(before.chemistry);
      expect(marks(host.document())).toEqual(marks(before.document));
      expect(saved(host.document())).toBe(saved(before.document));
      await expectHistoryAndChemistryUnchanged(host, file, before);
    });
  });

  // Another write while the editor is open (here a color command, which leaves the editor open) means
  // the present document is no longer the keystroke's: Escape takes the ordinary draft restore, which
  // keeps that write and strips only the draft label, and the attached mark stays where the write
  // normalized it. This pins the behaviour from before the fix, unchanged.
  it("a write by something else during the edit keeps the ordinary Escape: the other write stays", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      const atomId = await openLabelEditor(host, file, 44);
      const startAtom = atom(host.document(), file, atomId);
      await typeLabel(host, "N");
      await host.command("object.color.red");
      expect(editorElement(host)).not.toBeNull();
      const colored = host.document();
      expect(colored).not.toBe(before.document);

      await host.key("Escape", { code: "Escape" });
      expect(editorElement(host)).toBeNull();
      expect(host.status()).toBe("Atom label unchanged");
      const after = host.document();
      expect(atom(after, file, atomId).element).toBe(startAtom.element);
      expect(atom(after, file, atomId).labelLiteral).toBe(startAtom.labelLiteral);
      const labelColor = (document: ChemDraftDocument) => (molecule(document, file.moleculeId).style as
        { atomLabelColors?: Record<string, string> } | undefined)?.atomLabelColors?.[atomId];
      expect(labelColor(before.document)).toBeUndefined();
      expect(labelColor(colored)).toBeDefined();
      expect(labelColor(after)).toBe(labelColor(colored));
      expect(chemistry(after, file).formalCharges).toEqual({ ...before.chemistry.formalCharges, [file.oxygenId]: 1 });
      expect(host.canUndo()).toBe(true);
    });
  });

  // Restarting the editor on the same atom through its canvas hit target writes a fresh selection
  // snapshot. That write is the same edit's own, so Escape still puts the start document back exactly.
  it("a restart on the same atom through its hit target, then Escape, still restores the opened document", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      const atomId = await openLabelEditor(host, file, 46);
      await typeLabel(host, "N");
      expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(1);
      const drafted = host.document();
      const object = molecule(host.document(), file.moleculeId);
      const target = object.atoms.find(candidate => candidate.id === atomId)!;
      await host.pointer(host.objectElement(object.id), "pointerdown", target, 47);
      expect(editorElement(host)).not.toBeNull();
      expect(host.document(), "the restart wrote its own selection snapshot").not.toBe(drafted);

      await host.key("Escape", { code: "Escape" });
      expect(editorElement(host)).toBeNull();
      expect(host.status()).toBe("Atom label unchanged");
      expect(atom(host.document(), file, atomId).element).toBe(atom(before.document, file, atomId).element);
      expect(chemistry(host.document(), file)).toEqual(before.chemistry);
      expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(0);
      expect(marks(host.document())).toEqual(marks(before.document));
      expect(saved(host.document())).toBe(saved(before.document));
      expect(before.dirty).toBe(false);
      await expectHistoryAndChemistryUnchanged(host, file, before);
      expect(marks(host.document())).toEqual(marks(before.document));
    });
  });

  // A Save while the field is still empty writes the start document. Escape after typing puts that
  // document back exactly, so the file is not dirty: no spurious save prompt.
  it("Save with the field still empty, then typing and Escape: the restored document stays saved", async () => {
    const downloads: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => { downloads.push(blob); return "blob:saved"; });
    const urlRestore = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await withOpenedFile(platform, {}, async (host, file) => {
        const atomId = await openLabelEditor(host, file, 48);
        expect(editorElement(host)!.value).toBe("");
        await host.command("document.save");
        await waitUntil(() => downloads.length === 1, "save");
        expect(editorElement(host)).not.toBeNull();
        expect(host.dirty()).toBe(false);
        const before = await baseline(host, file);
        expect(saved(before.document)).toBe(saved(openChemDraftDocument(await downloads[0]!.text())));
        await typeLabel(host, "N");
        expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(1);

        await host.key("Escape", { code: "Escape" });
        expect(editorElement(host)).toBeNull();
        expect(host.status()).toBe("Atom label unchanged");
        expect(atom(host.document(), file, atomId).element).toBe(atom(before.document, file, atomId).element);
        expect(chemistry(host.document(), file)).toEqual(before.chemistry);
        expect(marks(host.document())).toEqual(marks(before.document));
        expect(saved(host.document())).toBe(saved(before.document));
        expect(host.dirty()).toBe(false);
        await expectHistoryAndChemistryUnchanged(host, file, before);
        expect(host.dirty()).toBe(false);
      });
    } finally {
      click.mockRestore();
      Object.assign(URL, urlRestore);
    }
  });

  it("Enter still commits the typed label as one Undo step", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      const atomId = await openLabelEditor(host, file, 45);
      await typeLabel(host, "N");
      await host.key("Enter", { code: "Enter" });
      expect(editorElement(host)).toBeNull();
      expect(atom(host.document(), file, atomId).element).toBe("N");
      expect(host.status()).toBe("Labeled atom N");
      expect(host.canUndo()).toBe(true);
      expect(host.dirty()).toBe(true);
      expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(1);
      expect(await host.historyStacks({ past: before.stacks.past.length + 1, future: 0 }))
        .toMatchObject({ past: [...before.stacks.past, expect.anything()], future: [] });
      const committed = host.document();
      await host.command("edit.undo");
      expect(atom(host.document(), file, atomId).element).toBe(atom(before.document, file, atomId).element);
      // The commit's Undo entry starts from the document the edit began on whenever only the edit's own keys wrote
      // since, as Escape's restore does: one Undo puts back the opened chemistry and the stray mark, untied
      // (label-edit-undo-keeps-loose-charge; it used to keep the draft-stripped preview, the oxygen charged).
      expect(chemistry(host.document(), file)).toEqual(before.chemistry);
      expect(marks(host.document())).toEqual(marks(before.document));
      expect(host.canUndo()).toBe(before.canUndo);
      // Redo gives back exactly the committed label and its attached charge.
      await host.command("edit.redo");
      expect(host.document().pages).toEqual(committed.pages);
      expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(1);
    });
  });
});
