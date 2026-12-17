// One drawing for the desktop, command-line and MCP native saves: a turned C–O whose bond-anchored
// −1 mark the raw pass gives to oxygen and the commit rule floats, an explicit lone pair on that
// oxygen, and an ethane on each of two pages.
import {
  createEmptyDocument,
  type ChemDraftDocument,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "../src";

type Owner = { objectId: string; atomId: string } | undefined;

const molecule = (
  id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[],
  frame: { x: number; y: number; width: number; height: number }, rotation = 0
): MoleculeObject => ({
  id, type: "molecule", ...frame, rotation, style: {}, atoms, bonds, structureFormat: "smiles",
  structure: nativeSingleBondGraphSmiles(atoms, bonds),
  chemistry: nativeSingleBondGraphMetadata(atoms, bonds),
  superatoms: [], rGroups: []
});

const ethane = (id: string): MoleculeObject => molecule(id,
  [{ id: "c1", element: "C", x: 600, y: 500, formalCharge: 0 }, { id: "c2", element: "C", x: 622, y: 500, formalCharge: 0 }],
  [{ id: "cc", fromAtomId: "c1", toAtomId: "c2", order: "single" }],
  { x: 600, y: 500, width: 22, height: 0 });

export function electronMarkSurfaceDocument(): ChemDraftDocument {
  const document = createEmptyDocument({ pageId: "p1", now: new Date("2026-01-01T00:00:00.000Z") });
  const methanol = molecule("A",
    [{ id: "c", element: "C", x: 160, y: 200, formalCharge: 0 }, { id: "o", element: "O", x: 240, y: 200, formalCharge: 0 }],
    [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }],
    { x: 160, y: 200, width: 80, height: 0 }, 90);
  // 10 px from the stored oxygen, 64.03 px from where it is drawn (200, 240); no stored mark field proves it.
  const charge: ElectronMarkObject = {
    id: "m", type: "electron-mark", markKind: "charge", charge: -1, x: 234, y: 184, width: 12, height: 12,
    rotation: 0, style: {}, anchor: { kind: "bond", objectId: "A", bondId: "co" }
  };
  const lonePair: ElectronMarkObject = {
    id: "lp", type: "electron-mark", markKind: "lone-pair", x: 196, y: 248, width: 8, height: 8,
    rotation: 0, style: {}, atomAssociation: "explicit", anchor: { kind: "atom", objectId: "A", atomId: "o" }
  };
  const first = ethane("E");
  document.pages[0]!.objects = [methanol, charge, lonePair, first];
  document.pages.push({ ...structuredClone(document.pages[0]!), id: "p2",
    objects: [{ ...structuredClone(first), id: "E2" }] });
  return document;
}

export const electronMarkSurfacePageIds = ["p1", "p2"] as const;
/** The raw pass on page p1. */
export const electronMarkSurfaceRawOwners: ReadonlyMap<string, Owner> = new Map<string, Owner>([
  ["m", { objectId: "A", atomId: "o" }], ["lp", { objectId: "A", atomId: "o" }]
]);
/** The commit rule on page p1: the turned molecule's oxygen is out of reach and unproven for `m`. */
export const electronMarkSurfaceCommittedOwners: ReadonlyMap<string, Owner> = new Map<string, Owner>([
  ["m", undefined], ["lp", { objectId: "A", atomId: "o" }]
]);
/** Every atom of every molecule keeps charge 0 and stores no mark field. */
export const electronMarkSurfaceAtomFields = {
  A: [{ id: "c", formalCharge: 0, markCharge: undefined, markRadicals: undefined },
    { id: "o", formalCharge: 0, markCharge: undefined, markRadicals: undefined }],
  E: [{ id: "c1", formalCharge: 0, markCharge: undefined, markRadicals: undefined },
    { id: "c2", formalCharge: 0, markCharge: undefined, markRadicals: undefined }],
  E2: [{ id: "c1", formalCharge: 0, markCharge: undefined, markRadicals: undefined },
    { id: "c2", formalCharge: 0, markCharge: undefined, markRadicals: undefined }]
} as const;
export const electronMarkSurfaceSmiles = { A: "CO", E: "CC", E2: "CC" } as const;

/** Each molecule's atoms as `{ id, formalCharge, markCharge, markRadicals }`, keyed by molecule id. */
export function electronMarkSurfaceAtomFieldsOf(document: ChemDraftDocument) {
  return Object.fromEntries(document.pages.flatMap(page => page.objects)
    .filter((object): object is MoleculeObject => object.type === "molecule")
    .map(molecule => [molecule.id, molecule.atoms.map(atom => ({ id: atom.id, formalCharge: atom.formalCharge,
      markCharge: atom.markCharge, markRadicals: atom.markRadicals }))]));
}
