// @vitest-environment jsdom
// label-editor-untouched-close (review of label-editor-reopens-blank): the label editor opens showing the atom's
// label, selected. A session in which nothing is typed must leave the drawing exactly as it was, however it ends:
// Enter, Escape, the editor losing focus, and a Save while it is still open. An untouched side-dependent label (SCN,
// stored with its bond side) went through the starting-label restoration, and the commit normalization after it
// attached a loose charge sign lying beside it, with no edit and no Undo entry; a Save while it was open wrote that
// normalized drawing. Enter could also rewrite a stored label whose visibility differs from what relabelling writes.
// Each file is opened as a user opens it (stored marks kept), and the editor is opened by a real Text tool press.
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { applyPatches, type ChemDraftDocument, type ElectronMarkObject, type MoleculeAtom, type MoleculeObject } from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import { applyChargeToolAtPoint, createNativeSavePayload, createPhase4Document, selectDocumentObjects } from "./documentWorkflow";
import { mountSessionHost, SESSION_PLATFORMS, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";

vi.mock("@scena/react-ruler", () => ({ default: () => null }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => false,
  loadDocumentSession: async () => undefined,
  saveDocumentSession: async () => {},
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));

const MOUSE = 1;
/** How far above the SCN atom the loose + sign sits, in page px: close enough that normalization attaches it. */
const SIGN_RISE = 18;

type LabelFile = { contents: string; atom: Partial<MoleculeAtom> };

/**
 * SCN written with its bond on the left, then turned round (its neighbour now on its right), so relabelling it now
 * would read the other isomer from the drawing. `sign`: a + sign just above it, tied to no atom. `visible`: the label
 * stored with an explicit visibility, as an imported file can hold it.
 */
function scnFile(options: { sign?: boolean; visible?: boolean }): LabelFile {
  const start = createPhase4Document("Untouched SCN");
  const scn: MoleculeAtom = {
    id: "s1", element: "SCN", x: 280, y: 300, formalCharge: 0, labelLiteral: true,
    labelBondSide: { side: "left", atomId: "c1" }, ...(options.visible ? { labelVisible: true } : {})
  };
  const molecule: MoleculeObject = {
    id: "scn", type: "molecule", x: 260, y: 280, width: 80, height: 40, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: [scn, { id: "c1", element: "C", x: 310, y: 300, formalCharge: 0 }],
    bonds: [{ id: "b1", fromAtomId: "c1", toAtomId: "s1", order: "single" }]
  };
  let document = applyPatches(start, [{ op: "addObject", pageId: start.pages[0].id, object: molecule }]);
  if (options.sign) {
    const placed = applyChargeToolAtPoint(document, 1, { x: 700, y: 80 });
    const plus = marks(placed)[0]!;
    const center = { x: scn.x, y: scn.y - SIGN_RISE };
    document = applyPatches(placed, [{ op: "updateObject", objectId: plus.id, changes: {
      x: center.x - plus.width / 2, y: center.y - plus.height / 2, anchor: { kind: "point", point: center }, atomAssociation: undefined
    } }], { now: phase4Timestamp });
  }
  return { contents: createNativeSavePayload(selectDocumentObjects(document, document.pages[0].id, [])).contents, atom: scn };
}

function marks(document: ChemDraftDocument): ElectronMarkObject[] {
  return document.pages[0].objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
}

function scnAtom(document: ChemDraftDocument): MoleculeAtom {
  const molecule = document.pages[0].objects.find(object => object.id === "scn");
  const atom = molecule?.type === "molecule" ? molecule.atoms.find(candidate => candidate.id === "s1") : undefined;
  if (!atom) throw new Error("Expected the SCN atom.");
  return atom;
}

function editor(host: SessionHost): HTMLInputElement | null {
  return host.container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
}

async function waitUntil(condition: () => boolean, label: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function openFile(host: SessionHost, platform: SessionPlatform, file: LabelFile, name: string) {
  const displayName = `${name}-${platform}.chemdraft`;
  const path = platform === "windows" ? `C:\\Users\\tester\\${displayName}` : `/Users/tester/${displayName}`;
  const params = new URLSearchParams({ openDocumentText: file.contents, path, displayName });
  window.history.replaceState(null, "", `/?agentBridge=1#${params.toString()}`);
  await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await waitUntil(() => host.snapshot().file.path === path &&
    host.document().pages[0].objects.some(object => object.id === "scn"), `open ${displayName}`);
}

/** Opens SCN's label editor with a Text tool press: it shows SCN, selected, and nothing is typed. */
async function openEditor(host: SessionHost) {
  await host.command("tool.text");
  const atom = scnAtom(host.document());
  host.separatePresses();
  await host.pointer(host.objectElement("scn"), "pointerdown", { x: atom.x, y: atom.y }, MOUSE);
  await host.pointerToOwner("pointerup", { x: atom.x, y: atom.y }, MOUSE);
  const input = editor(host);
  expect(input?.getAttribute("data-atom-id")).toBe("s1");
  expect(input?.value).toBe("SCN");
}

/** The drawing is exactly the opened one: every object, byte for byte, no Undo entry, not dirty. */
function expectUnchanged(host: SessionHost, opened: ChemDraftDocument) {
  expect(host.document().pages).toEqual(opened.pages);
  expect(createNativeSavePayload(selectDocumentObjects(host.document(), host.document().pages[0].id, [])).contents)
    .toBe(createNativeSavePayload(selectDocumentObjects(opened, opened.pages[0].id, [])).contents);
  expect(host.canUndo()).toBe(false);
  expect(host.dirty()).toBe(false);
}

type Close = "Enter" | "Escape" | "blur";

async function close(host: SessionHost, how: Close) {
  if (how === "blur") {
    // A click elsewhere in the app: the window keeps focus (see atomLabelEditFocus's blurWithinFocusedWindow).
    const hasFocus = vi.spyOn(window.document, "hasFocus").mockReturnValue(true);
    try { await act(async () => { editor(host)!.blur(); }); } finally { hasFocus.mockRestore(); }
  } else {
    await host.key(how, { code: how });
  }
  expect(editor(host)).toBeNull();
}

/** Captures what Save writes in the browser build: the downloaded file's text. */
function captureDownloads() {
  const downloads: Blob[] = [];
  const restore = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
  Object.assign(URL, { createObjectURL: vi.fn((blob: Blob) => { downloads.push(blob); return "blob:saved"; }), revokeObjectURL: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return { downloads, dispose: () => { click.mockRestore(); Object.assign(URL, restore); } };
}

describe.each(SESSION_PLATFORMS)("an untouched label editor changes nothing (%s)", platform => {
  async function withFile(file: LabelFile, name: string, body: (host: SessionHost, opened: ChemDraftDocument) => Promise<void>) {
    const host = await mountSessionHost({ document: createPhase4Document("Start"), platform, nativePalette: false });
    try {
      await openFile(host, platform, file, name);
      await body(host, host.document());
    } finally { await host.dispose(); }
  }

  // One file holds both hazards: a stored SCN label imported with an explicit visibility, and a loose + sign beside it.
  const file = () => scnFile({ sign: true, visible: true });

  function expectOpened(opened: ChemDraftDocument) {
    expect(scnAtom(opened)).toMatchObject({
      element: "SCN", formalCharge: 0, labelVisible: true, labelBondSide: { side: "left", atomId: "c1" }
    });
    expect(marks(opened)[0]).toMatchObject({ markKind: "charge", anchor: { kind: "point" } });
  }

  it.each(["Enter", "Escape", "blur"] as const)("closed by %s: the label as stored, the sign loose, nothing recorded", async how => {
    await withFile(file(), `scn-${how}`, async (host, opened) => {
      expectOpened(opened);
      await openEditor(host);
      await close(host, how);
      expectUnchanged(host, opened);
      expect(scnAtom(host.document())).toMatchObject({ formalCharge: 0, labelVisible: true });
    });
  });

  it.each(["Enter", "Escape", "blur"] as const)("a Save while it is open writes the drawing as opened; then %s changes nothing",
    async how => {
      const save = captureDownloads();
      try {
        await withFile(file(), `scn-save-${how}`, async (host, opened) => {
          await openEditor(host);
          await host.command("document.save");
          await waitUntil(() => save.downloads.length === 1, "save");
          expect(editor(host)).not.toBeNull();
          const written = openChemDraftPayload(await save.downloads[0]!.text()).document!;
          expect(written.pages).toEqual(opened.pages);
          expect(scnAtom(written)).toMatchObject({ formalCharge: 0, labelVisible: true });
          expect(marks(written)[0]?.anchor.kind).toBe("point");
          await close(host, how);
          expectUnchanged(host, opened);
        });
      } finally { save.dispose(); }
    });
});
