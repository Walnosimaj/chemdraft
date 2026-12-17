import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyPatches,
  createEmptyDocument,
  type ChemDraftDocument,
  type DocumentObject,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { PluginApiVersion, type PluginCommandContext } from "@chemdraft/plugin-api";
import { PluginHost, type RequestDocument } from "@chemdraft/plugin-host";
import { normalizeCommittedDocument } from "../../documentWorkflow";
import { createPluginWriteGate } from "../applyPluginDocumentPatch";
import { createRequestHistory } from "./requestHistory";

const now = "2026-12-09T00:00:00.000Z";
const a0: MoleculeAtom = { id: "a0", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 };
const e0: MoleculeAtom = { id: "e0", element: "C", x: 226, y: 200, formalCharge: 0 };
const e1: MoleculeAtom = { id: "e1", element: "C", x: 248, y: 200, formalCharge: 0 };
const ee: MoleculeBond = { id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" };

function molecule(id: string, atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  return {
    id, type: "molecule", x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
    rotation: 0, style: {}, structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds), atoms: [...atoms], bonds: [...bonds], superatoms: [], rGroups: []
  };
}

function mark(id: string, center: { x: number; y: number }, fields: Partial<ElectronMarkObject> = {}): ElectronMarkObject {
  return {
    id, type: "electron-mark", markKind: "charge", charge: 1, atomAssociation: "explicit",
    anchor: { kind: "point", point: center }, x: center.x - 6, y: center.y - 6,
    width: 12, height: 12, rotation: 0, style: {}, ...fields
  };
}

const na = molecule("na", [a0], []);
const eth = molecule("eth", [e0, e1], [ee]);
const plus = mark("plus", { x: 214, y: 190 }, { anchor: { kind: "atom", objectId: "na", atomId: "a0" } });
const lpE = mark("lpE", { x: 256, y: 192 }, {
  markKind: "lone-pair", charge: undefined, anchor: { kind: "atom", objectId: "eth", atomId: "e1" }
});
const free = mark("free", { x: 500, y: 500 });
const t1: DocumentObject = {
  id: "t1", type: "text", text: "Unrelated", spans: [],
  x: 600, y: 500, width: 60, height: 20, rotation: 0, style: {}
};

function drawing(): ChemDraftDocument {
  const empty = createEmptyDocument({ now });
  const pageId = empty.pages[0]!.id;
  return normalizeCommittedDocument(applyPatches(empty, [
    ...[na, eth, plus, lpE, free, t1].map(object => ({ op: "addObject", pageId, object }) as const),
    { op: "setSelection", pageId, objectIds: ["na"] }
  ], { now }));
}

function objectOf<T extends DocumentObject>(document: ChemDraftDocument, id: string): T | undefined {
  return document.pages[0]!.objects.find(object => object.id === id) as T | undefined;
}

function snapshot(document: ChemDraftDocument) {
  const ethane = objectOf<MoleculeObject>(document, "eth")!;
  return {
    naPresent: objectOf(document, "na") !== undefined,
    plusPresent: objectOf(document, "plus") !== undefined,
    lpEPresent: objectOf(document, "lpE") !== undefined,
    freePresent: objectOf(document, "free") !== undefined,
    ethAtoms: ethane.atoms.map(atom => ({
      id: atom.id, formalCharge: atom.formalCharge, markCharge: atom.markCharge
    })),
    ethFormula: nativeSingleBondGraphMetadata(ethane.atoms, ethane.bonds).formula,
    ethSmiles: nativeSingleBondGraphSmiles(ethane.atoms, ethane.bonds)
  };
}

const expectedNeutralEthane = molecule("expected-neutral-ethane", [e0, e1], [ee]);
const neutralSnapshot = {
  naPresent: false, plusPresent: false, lpEPresent: true, freePresent: true,
  ethAtoms: [{ id: "e0", formalCharge: 0, markCharge: undefined }, { id: "e1", formalCharge: 0, markCharge: undefined }],
  ethFormula: nativeSingleBondGraphMetadata(expectedNeutralEthane.atoms, expectedNeutralEthane.bonds).formula,
  ethSmiles: nativeSingleBondGraphSmiles(expectedNeutralEthane.atoms, expectedNeutralEthane.bonds)
};
const requestRefusal = 'Invalid native reference "na" in "plus".';

interface RequestOutcome {
  before: ChemDraftDocument;
  after: ChemDraftDocument;
  historyLength: number;
  result: unknown;
}

describe("request-bound electron-mark delete", () => {
  let outcome: RequestOutcome;
  let finish: () => Promise<void>;

  beforeAll(async () => {
    let pinned = drawing();
    const before = pinned;
    const requestDocument: RequestDocument = {
      key: "instance-first", read: () => pinned,
      viewport: () => ({ x: 0, y: 0, width: 500, height: 500 })
    };
    const history: { before: ChemDraftDocument; after: ChemDraftDocument; label: string }[] = [];
    const edits = new Set<() => void>();
    const gate = createPluginWriteGate({ isGestureActive: () => false });
    const host = new PluginHost({
      getActiveDocument: () => pinned,
      getActiveDocumentKey: () => "first",
      captureRequestDocument: () => requestDocument,
      applyDocumentPatch: () => ({ applied: true, objectIds: [] }),
      openRequestHistory: (target, label) => createRequestHistory(target, {
        run: fn => gate.run(fn),
        onEdit: listener => { edits.add(listener); return () => edits.delete(listener); },
        commit(after, label, amend, guard) {
          const final = normalizeCommittedDocument(after);
          guard(final);
          if (amend) history.at(-1)!.after = final;
          else history.push({ before: pinned, after: final, label });
          pinned = final;
        }
      }, label)
    });
    let context!: PluginCommandContext;
    let release!: () => void;
    const command = "plugin.electronMarkRequestDelete.run";
    host.registerPlugin({
      id: "org.test.electronMarkRequestDelete", name: "Electron mark request delete", entry: "index.js", version: "0",
      apiVersion: `^${PluginApiVersion}`, permissions: ["document.read", "document.write", "selection.read", "chemistry.compute"],
      contributes: { commands: [{ id: command, title: "Delete requested sodium" }] }
    }, { commandHandlers: { [command]: ctx => {
      context = ctx;
      return new Promise<void>(resolve => { release = resolve; });
    } } });
    const invocation = host.invokeCommand(command, { writeSelection: { objectIds: ["na"], molecules: [] } });
    finish = async () => { release(); await invocation; gate.dispose(); };
    const begun = await context.requests!.begin({ label: "Delete requested sodium" });
    if (!begun.ok) throw new Error(begun.error.message);
    const result = await context.documents.applyRequestPatch!({
      requestId: begun.value.requestId, patch: { op: "removeObject", objectId: "na" }
    });
    outcome = { before, after: pinned, historyLength: history.length, result };
  }, 30_000);

  afterAll(async () => {
    await finish();
  });

  it("delete-leaves-charge-mark | plugin request-bound write | MK-09 defect, pinned", () => {
    // Preflight assertRequestReferences (packages/plugin-host/src/requestWrites.ts) runs before the desktop chemistry check.
    expect(outcome.result).toEqual({ ok: false, error: { code: "invalid", message: requestRefusal } });
    expect(outcome.after).toBe(outcome.before);
    expect(outcome.historyLength).toBe(0);
  });

  it.fails("delete-leaves-charge-mark | plugin request-bound write | flip MK-09", () => {
    expect(outcome.result).toMatchObject({ ok: true });
    expect(snapshot(outcome.after)).toEqual(neutralSnapshot);
    expect(outcome.historyLength).toBe(1);
  });
});
