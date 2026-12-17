// The desktop answer the command-line and MCP native saves must match (packages/chemdraft-mcp/src/server.test.ts,
// "desktop, CLI and MCP agree on electron-mark owners"). The desktop save does not run the owner batch
// itself, so this control checks the batch on the same page directly.
// The parser belongs to cdx-compat, not the desktop app; this path follows per-package module folders.
import { XMLParser } from "../../../packages/cdx-compat/node_modules/fast-xml-parser";
import { describe, expect, it, vi } from "vitest";
import type { ElectronMarkObject, MoleculeObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { cdxElementFromOrderedTree, type CdxElement } from "../../../packages/cdx-compat/src/cdxBinary";
import { committedElectronMarkAssignments, nativeElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import { createNativeSavePayload, normalizeCommittedDocument } from "./documentWorkflow";
import {
  electronMarkSurfaceAtomFields,
  electronMarkSurfaceAtomFieldsOf,
  electronMarkSurfaceCommittedOwners,
  electronMarkSurfaceDocument,
  electronMarkSurfaceRawOwners
} from "../../../packages/document-workflow-core/test/electronMarkSurfaceFixture";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));

const descendants = (node: CdxElement): CdxElement[] => [node, ...node.kids.flatMap(descendants)];

/** One lone-pair graphic whose `<represent>` names oxygen's node: the file's only `Element="8"` node,
 * which is also the end (`E`) of the one bond in that node's fragment. */
function expectLonePairOnOxygen(contents: string) {
  const all = descendants(cdxElementFromOrderedTree(new XMLParser({
    preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", trimValues: false
  }).parse(contents)));
  const oxygens = all.filter(node => node.name === "n" && node.attrs.Element === "8");
  expect(oxygens).toHaveLength(1);
  const oxygenId = oxygens[0]!.attrs.id;
  expect(oxygenId).toBeTruthy();
  const fragments = all.filter(node => node.name === "fragment" && node.kids.includes(oxygens[0]!));
  expect(fragments).toHaveLength(1);
  const bonds = fragments[0]!.kids.filter(node => node.name === "b");
  expect(bonds).toHaveLength(1);
  expect(bonds[0]!.attrs.E).toBe(oxygenId);
  const graphics = all.filter(node => node.name === "graphic" && node.attrs.SymbolType === "LonePair");
  expect(graphics).toHaveLength(1);
  const represents = graphics[0]!.kids.filter(node => node.name === "represent");
  expect(represents).toHaveLength(1);
  expect(represents[0]!.attrs.object).toBe(oxygenId);
}

describe("desktop native save of the electron-mark owner surface", () => {
  it("credits the turned molecule's bond-anchored mark to no atom and links the lone pair to oxygen", () => {
    const document = electronMarkSurfaceDocument();
    const page = document.pages[0]!;
    expect(page.id).toBe("p1");
    expect(nativeElectronMarkAssignments(page).anchorByMarkId).toStrictEqual(new Map(electronMarkSurfaceRawOwners));
    expect(committedElectronMarkAssignments(page).anchorByMarkId).toStrictEqual(new Map(electronMarkSurfaceCommittedOwners));

    const committed = normalizeCommittedDocument(document);
    const objects = committed.pages[0]!.objects;
    const mark = objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === "m");
    expect(mark?.anchor).toStrictEqual({ kind: "bond", objectId: "A", bondId: "co" });
    const methanol = objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === "A");
    expect(methanol?.atoms.find(atom => atom.id === "o")?.formalCharge).toBe(0);

    const contents = createNativeSavePayload(document).contents;
    expectLonePairOnOxygen(contents);
    const reopened = openChemDraftPayload(contents).document;
    if (!reopened) throw new Error("The saved envelope has no native document.");
    expect(electronMarkSurfaceAtomFieldsOf(reopened)).toStrictEqual(electronMarkSurfaceAtomFields);
  });
});
