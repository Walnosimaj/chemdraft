import { describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import { createEmptyDocument, toEngineDocument, type ChemDraftDocument, type DocumentPatch,
  type ElectronMarkObject, type MoleculeObject, type TextObject } from "@chemdraft/chem-core";
import { nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { PluginApiVersion, type PluginCommandContext } from "@chemdraft/plugin-api";
import { PluginHost, type PluginPatchApplicationRequest, type RequestDocument } from "@chemdraft/plugin-host";
import { normalizeCommittedDocument } from "../../documentWorkflow";
import { createPluginWriteGate } from "../applyPluginDocumentPatch";
import { buildPluginTablePatch } from "../buildPluginTablePatch";
import { createFigurePlanProviders } from "../figurePlans";
import { measure } from "../depiction/measureRegion";
import { createRequestHistory } from "./requestHistory";

const na: MoleculeObject = {
  id: "na", type: "molecule", x: 190, y: 190, width: 20, height: 20, rotation: 0, style: {},
  structureFormat: "smiles", structure: "[Na+]",
  atoms: [{ id: "a0", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 }],
  bonds: [], superatoms: [], rGroups: []
};
const eth: MoleculeObject = {
  id: "eth", type: "molecule", x: 216, y: 190, width: 42, height: 20, rotation: 0, style: {},
  structureFormat: "smiles", structure: "CC",
  atoms: [
    { id: "e0", element: "C", x: 226, y: 200, formalCharge: 0 },
    { id: "e1", element: "C", x: 248, y: 200, formalCharge: 0 }
  ],
  bonds: [{ id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" }], superatoms: [], rGroups: []
};
const plus: ElectronMarkObject = {
  id: "plus", type: "electron-mark", markKind: "charge", charge: 1,
  anchor: { kind: "atom", objectId: "na", atomId: "a0" }, atomAssociation: "explicit",
  x: 208, y: 184, width: 12, height: 12, rotation: 0, style: {}
};
const lpE: ElectronMarkObject = {
  id: "lpE", type: "electron-mark", markKind: "lone-pair",
  anchor: { kind: "atom", objectId: "eth", atomId: "e1" },
  x: 250, y: 186, width: 12, height: 12, rotation: 0, style: {}
};
const free: ElectronMarkObject = {
  id: "free", type: "electron-mark", markKind: "charge", charge: 1,
  anchor: { kind: "point", point: { x: 500, y: 500 } }, atomAssociation: "explicit",
  x: 494, y: 494, width: 12, height: 12, rotation: 0, style: {}
};
const t1: TextObject = {
  id: "t1", type: "text", x: 400, y: 300, width: 40, height: 16, rotation: 0, style: {}, text: "Note", spans: []
};
const patchA: DocumentPatch = { op: "updateObject", objectId: "t1", changes: { style: { color: "#123456" } } };

function W(scope: string[]): ChemDraftDocument {
  const blank = createEmptyDocument();
  return { ...blank, pages: [{ ...blank.pages[0]!, objects: [na, eth, plus, lpE, free, t1] }], selection: { objectIds: scope } };
}

const canonical = (smiles: string) => Molecule.fromSmiles(smiles).toIsomericSmiles();

function expectPinnedRecords(document: ChemDraftDocument) {
  const objects = document.pages[0]!.objects;
  const installedPlus = objects.find(object => object.id === "plus") as ElectronMarkObject;
  expect(installedPlus).toMatchObject({
    anchor: { kind: "atom", objectId: "na", atomId: "a0" }, atomAssociation: "explicit"
  });
  const installedLpE = objects.find(object => object.id === "lpE") as ElectronMarkObject;
  expect(installedLpE).toMatchObject({ anchor: { kind: "atom", objectId: "eth", atomId: "e1" } });
  expect(installedLpE).not.toHaveProperty("atomAssociation");
  expect(objects.find(object => object.id === "free")).toEqual(free);
  const installedNa = objects.find(object => object.id === "na") as MoleculeObject;
  expect(installedNa.atoms).toHaveLength(1);
  expect(installedNa.atoms.map(atom => atom.id)).toEqual(["a0"]);
  expect(installedNa.bonds).toEqual([]);
  expect(canonical(nativeSingleBondGraphSmiles(installedNa.atoms, installedNa.bonds))).toBe("[Na+]");
  expect(canonical(installedNa.structure)).toBe("[Na+]");
  expect(installedNa.atoms.find(atom => atom.id === "a0")).toMatchObject({ formalCharge: 1, markCharge: 1 });
  const installedEth = objects.find(object => object.id === "eth") as MoleculeObject;
  expect(installedEth.atoms).toHaveLength(2);
  expect(installedEth.atoms.map(atom => atom.id)).toEqual(["e0", "e1"]);
  expect(installedEth.bonds).toEqual([{ id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" }]);
  expect(canonical(nativeSingleBondGraphSmiles(installedEth.atoms, installedEth.bonds))).toBe("CC");
  expect(canonical(installedEth.structure)).toBe("CC");
  for (const id of ["e0", "e1"]) {
    const atom = installedEth.atoms.find(candidate => candidate.id === id)!;
    expect(atom.formalCharge).toBe(0);
    expect(atom.markCharge ?? 0).toBe(0);
  }
  const installedMolecules = objects.filter((object): object is MoleculeObject => object.type === "molecule");
  for (const molecule of installedMolecules) {
    for (const atom of molecule.atoms) expect(atom.markRadicals ?? 0).toBe(0);
  }
  expect((objects.find(object => object.id === "t1") as TextObject).style.color).toBe("#123456");
}

const command = "plugin.requests.send";
const plugin = "org.test.requests";

function setup(scope: string[]) {
  const initial = toEngineDocument(W(scope));
  const pageId = initial.pages[0]!.id;
  let pinned: ChemDraftDocument | undefined = initial;
  const foreground = toEngineDocument(createEmptyDocument());
  let active = "first";
  const history: { before: ChemDraftDocument; after: ChemDraftDocument; label: string }[] = [];
  const edits = new Set<() => void>();
  const gesture = { active: false };
  const gate = createPluginWriteGate({ isGestureActive: () => gesture.active });
  const ordinary = vi.fn((application: PluginPatchApplicationRequest) => gate.run(() => {
    application.signal?.throwIfAborted();
    return { applied: true as const, objectIds: [] };
  }));
  const document: RequestDocument = { key: "instance-first", read: () => pinned,
    viewport: () => ({ x: 0, y: 0, width: 500, height: 500 }) };
  const host = new PluginHost({
    getActiveDocument: () => active === "first" ? pinned : foreground,
    getActiveDocumentKey: () => active,
    captureRequestDocument: () => active === "first" ? document : { key: "instance-second", read: () => foreground },
    requestDepiction: {
      ...createFigurePlanProviders(),
      measure,
      inspectStructure: async () => ({ ok: false, error: { code: "unsupported", message: "No inspection provider." } }),
      rings: async () => ({ ok: false, error: { code: "unsupported", message: "No ring provider." } }),
      renderRegion: async () => ({ ok: false, error: { code: "unsupported", message: "No raster provider." } })
    },
    buildTablePatch: buildPluginTablePatch,
    applyDocumentPatch: ordinary,
    openRequestHistory: (target, label) => createRequestHistory(target, {
      run: fn => gate.run(fn),
      onEdit: listener => { edits.add(listener); return () => edits.delete(listener); },
      commit(after, label, amend, guard) {
        const final = normalizeCommittedDocument(after);
        guard(final);
        if (amend) history.at(-1)!.after = final;
        else history.push({ before: pinned!, after: final, label });
        pinned = final;
      }
    }, label)
  });
  let context!: PluginCommandContext;
  let release!: () => void;
  host.registerPlugin({ id: plugin, name: "Request plugin", entry: "index.js", version: "0",
    apiVersion: `^${PluginApiVersion}`, permissions: ["document.read", "document.write", "selection.read", "chemistry.compute"],
    contributes: { commands: [{ id: command, title: "Send" }] }
  }, { commandHandlers: {
    [command]: ctx => { context = ctx; return new Promise<void>(resolve => { release = resolve; }); }
  } });
  const invocation = host.invokeCommand(command, { writeSelection: { objectIds: scope, molecules: [] } });
  return { pageId, history, context,
    pinned: () => pinned!,
    finish: async () => { release(); await invocation; gate.dispose(); },
    async begin() {
      const result = await context.requests!.begin({ label: "Draw requested objects" });
      if (!result.ok) throw new Error(result.error.message);
      return result.value.requestId;
    }
  };
}

describe("electron mark request writer baselines", () => {
  it("marks-one-ownership-rule | request-bound write | accepted, pinned", async () => {
    const f = setup(["t1"]);
    try {
      const requestId = await f.begin();
      const result = await f.context.documents.applyRequestPatch!({ requestId, patch: patchA });
      expect(result).toEqual({ ok: true, value: { touched: [{ pageId: f.pageId, objectId: "t1" }], insertions: [] } });
      expect(f.history).toHaveLength(1);
      expectPinnedRecords(f.history[0]!.after);
    } finally { await f.finish(); }
  });

  it("marks-one-ownership-rule | request-bound write | refused, pinned", async () => {
    const f = setup(["t1"]);
    try {
      const before = f.pinned();
      const requestId = await f.begin();
      const p: ElectronMarkObject = {
        id: "p", type: "electron-mark", markKind: "lone-pair",
        anchor: { kind: "point", point: { x: 248, y: 214 } },
        x: 242, y: 208, width: 12, height: 12, rotation: 0, style: {}
      };
      const result = await f.context.documents.applyRequestPatch!({ requestId, patch: {
        op: "addObject", pageId: f.pageId, object: p
      } });
      expect(result).toEqual({ ok: false, error: { code: "chemistry",
        message: 'Desktop normalization would change the atom associated with electron mark "p".' } });
      expect(f.history).toHaveLength(0);
      expect(f.pinned()).toBe(before);
    } finally { await f.finish(); }
  });
});
