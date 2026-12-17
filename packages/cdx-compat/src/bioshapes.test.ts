import { describe, expect, it, vi } from "vitest";
import { applyPatch, applyPatches, parseDocument, serializeDocument, type ChemDraftDocument, type DocumentObject, type GraphicObject, type GroupObject, type UnknownCompatibilityObject } from "@chemdraft/chem-core";
import { cdxmlFixtures } from "@chemdraft/fixtures";
import { planNativeArtVisual, planPageSvgRender, type PageSvgFragment } from "@chemdraft/layout-engine";
import { BIOSHAPE_MAX_OUTLINE_NODES, bioshapeOutline, translateBioshapeNodes, type BioshapePathNode } from "./bioshapeGeometry";
import { cdxmlToCssPx } from "./coordinates";
import { readCdx, type CdxElement } from "./cdxBinary";
import { elementView, parseCdxml, type OrderedXmlTree, type XmlElementView } from "./cdxmlXml";
import { BIOSHAPE_OUTLINE_NODE_BUDGET, BIOSHAPE_PARAMETER_ATTRIBUTES, BIOSHAPE_TYPES, bioshapeFrame, bioshapePathNodes, bioshapePlacement, readBioshape, shiftBioshapeAttributes } from "./bioshapes";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload, type ChemDraftOpenResult } from "./index";

// Every outline the import builds goes through bioshapeOutline: wrapped (calling through) so a test can count what was built.
vi.mock("./bioshapeGeometry", async importOriginal => {
  const original = await importOriginal<typeof import("./bioshapeGeometry")>();
  return { ...original, bioshapeOutline: vi.fn(original.bioshapeOutline) };
});

const common = cdxmlFixtures["bioshapes-common.cdxml"];
const undrawn = cdxmlFixtures["bioshapes-undrawn.cdxml"];
const oriented = cdxmlFixtures["bioshape-oriented.cdxml"];
const drawnFixture = cdxmlFixtures["bioshapes-drawn.cdxml"];
const membraneFixture = cdxmlFixtures["bioshapes-membrane.cdxml"];

function requireDocument(result: ChemDraftOpenResult): ChemDraftDocument {
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

/** A bioshape as imported: a placeholder box, or (a drawn type) a native path graphic. */
type BioshapeObject = UnknownCompatibilityObject | GraphicObject;

function isDrawn(object: BioshapeObject): object is GraphicObject {
  return object.type === "graphic";
}

function bioshapeObjects(document: ChemDraftDocument): BioshapeObject[] {
  return document.pages[0].objects.filter((object): object is BioshapeObject =>
    (object.type === "unknown-compatibility-object" && object.sourceObjectType === "bioshape")
    || (object.type === "graphic" && object.compatibility?.unknown.cdxmlBioshape !== undefined));
}

function bySourceId(document: ChemDraftDocument, id: string): BioshapeObject {
  const found = bioshapeObjects(document).find(object => object.compatibility?.originalId === id);
  expect(found, `bioshape ${id}`).toBeDefined();
  return found!;
}

function placeholderBySourceId(document: ChemDraftDocument, id: string): UnknownCompatibilityObject {
  const found = bySourceId(document, id);
  expect(found.type).toBe("unknown-compatibility-object");
  return found as UnknownCompatibilityObject;
}

function drawnBySourceId(document: ChemDraftDocument, id: string): GraphicObject {
  const found = bySourceId(document, id);
  expect(found.type).toBe("graphic");
  return found as GraphicObject;
}

/** The kept source element: a placeholder's `raw`, a drawn bioshape's `cdxmlBioshape`. */
function rawElement(object: BioshapeObject): XmlElementView {
  return (isDrawn(object) ? object.compatibility!.unknown.cdxmlBioshape : object.raw) as XmlElementView;
}

/** Move through chem-core's own moveObject patch, as plugins and the patch engine do; the moved document. */
function moveBy(document: ChemDraftDocument, moves: readonly (readonly [BioshapeObject, number, number])[]): ChemDraftDocument {
  return applyPatches(document, moves.map(([object, dx, dy]) => ({ op: "moveObject" as const, objectId: object.id, x: object.x + dx, y: object.y + dy })));
}

function frameOf(object: DocumentObject) {
  return { x: object.x, y: object.y, width: object.width, height: object.height };
}

/** CDXML "left top right bottom" in points, as a page-space frame. */
function frame(left: number, top: number, right: number, bottom: number) {
  return { x: cdxmlToCssPx(left), y: cdxmlToCssPx(top), width: cdxmlToCssPx(right - left), height: cdxmlToCssPx(bottom - top) };
}

function expectFrameClose(actual: ReturnType<typeof frameOf>, expected: ReturnType<typeof frameOf>) {
  for (const key of ["x", "y", "width", "height"] as const) expect(actual[key]).toBeCloseTo(expected[key], 6);
}

function withoutId(attributes: Readonly<Record<string, string>>): Record<string, string> {
  const { id: _id, ...rest } = attributes;
  return rest;
}

function rawAttributes(object: BioshapeObject): Record<string, string> {
  return rawElement(object).attributes;
}

function xmlElements(tree: OrderedXmlTree, name: string): XmlElementView[] {
  return tree.flatMap(node => {
    const element = elementView(node);
    if (!element) return [];
    return [...(element.name === name ? [element] : []), ...xmlElements(element.children, name)];
  });
}

function cdxElements(root: CdxElement, name: string): CdxElement[] {
  return [...(root.name === name ? [root] : []), ...root.kids.flatMap(kid => cdxElements(kid, name))];
}

/** Every written bioshape, and the color each color index names in the written table. */
function writtenFile(output: { contents: string } | { bytes: Uint8Array }): { bioshapes: Record<string, string>[]; colorAt: (index: string | undefined) => string | undefined } {
  let bioshapes: Record<string, string>[];
  let table: Record<string, string>[];
  if ("bytes" in output) {
    const root = readCdx(output.bytes);
    bioshapes = cdxElements(root, "bioshape").map(element => element.attrs);
    table = cdxElements(root, "color").map(element => element.attrs);
  } else {
    // Only the visible layer: ChemDraft's object tags hold no bioshape.
    const tree = parseCdxml(output.contents);
    bioshapes = xmlElements(tree, "bioshape").map(element => element.attributes);
    table = xmlElements(xmlElements(tree, "colortable").flatMap(element => element.children), "color").map(element => element.attributes);
  }
  const hex = (component: string) => Math.round(Number(component) * 255).toString(16).padStart(2, "0");
  const colors = table.map(color => `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`);
  return { bioshapes, colorAt: index => index === undefined ? undefined : colors[Number(index) - 2] };
}

const exporters = {
  "CDXML": (document: ChemDraftDocument, embedNativePayload: boolean) => exportDocumentToCdxml(document, { embedNativePayload }),
  "CDX": (document: ChemDraftDocument, embedNativePayload: boolean) => exportDocumentToCdx(document, { embedNativePayload })
} as const;

function reopen(output: { contents: string } | { bytes: Uint8Array }): ChemDraftOpenResult {
  return "bytes" in output ? importCdx(output.bytes) : openChemDraftPayload(output.contents);
}

describe("bioshape module", () => {
  it("lists every type the format defines, with readable labels, and the per-type parameters", () => {
    expect(BIOSHAPE_TYPES.map(type => type.name)).toEqual(expect.arrayContaining(["Immunoglobin", "Receptor", "1SubstrateEnzyme",
      "2SubstrateEnzyme", "GProteinAlpha", "GProteinBeta", "GProteinGamma", "IonChannel", "MembraneLine", "DNA", "HelixProtein",
      "Mitochondrion", "RibosomeA", "RibosomeB", "tRNA", "Cloud", "Golgi", "EndoplasmicReticulum"]));
    expect(BIOSHAPE_TYPES.map(type => type.name)).not.toContain("Undefined");
    expect(BIOSHAPE_TYPES.find(type => type.name === "Immunoglobin")?.label).toBe("immunoglobulin");
    expect(BIOSHAPE_PARAMETER_ATTRIBUTES).toHaveLength(15);
    expect(BIOSHAPE_PARAMETER_ATTRIBUTES).toEqual(expect.arrayContaining(["EnzymeReceptorSize", "NeckWidth", "DNAWaveHeight", "GproteinUpperHeight"]));
  });

  it("reads attributes and names which ones place the shape", () => {
    const shape = readBioshape({ BioShapeType: "Immunoglobin", BoundingBox: "100 100 160 180", color: "4", bgcolor: "5", LineWidth: "1.5",
      FadePercent: "40", FillType: "Solid", NeckWidth: "6", RotationAngle: "30", Center3D: "130 140 0" });
    expect(shape).toMatchObject({ type: { knownName: "Immunoglobin" }, parameters: { NeckWidth: "6" }, color: "4", bgcolor: "5", lineWidth: 1.5,
      fadePercent: 40, fillType: "Solid", rotationAngle: 30, boundingBox: { left: 100, top: 100, right: 160, bottom: 180 }, center: { x: 130, y: 140 },
      placement: "box" });
    expect(readBioshape({ Center3D: "1 2 0", MajorAxisEnd3D: "3 2 0" }).placement).toBe("axes");
    expect(readBioshape({ Head3D: "1 2 0", Tail3D: "3 2 0" }).placement).toBe("ends");
    expect(readBioshape({ p: "1 2" }).placement).toBe("point");
    expect(readBioshape({ BoundingBox: "not a box" }).placement).toBe("none");
  });

  it("shifts the box and every point, keeping z, and names a malformed one it cannot move", () => {
    const attributes = { BoundingBox: "10 20 30 40", p: "5 6", Center3D: "1 2 7", Head3D: "3 4", Tail3D: "bad", NeckWidth: "6" };
    expect(shiftBioshapeAttributes(attributes, { x: 1.5, y: -2 })).toEqual(["Tail3D"]);
    expect(attributes).toEqual({ BoundingBox: "11.5 18 31.5 38", p: "6.5 4", Center3D: "2.5 0 7", Head3D: "4.5 2", Tail3D: "bad", NeckWidth: "6" });
  });
});

describe("bioshape import", () => {
  it("warns once per bioshape, naming its type, instead of the generic unsupported-object warning", () => {
    const result = openChemDraftPayload(common);
    expect(result.warnings.filter(warning => warning.code === "cdxml.object_import_unsupported")).toEqual([]);
    const typeOf = (warning: { message: string }) => warning.message.match(/bioshape (\d+) \(([^)]*)\)/)!.slice(1);
    // Drawn types: a native outline, with a note that it is ChemDraft's own.
    const drawn = result.warnings.filter(warning => warning.code === "cdxml.bioshape_drawn_approximation");
    expect(drawn.map(typeOf)).toEqual([["11", "immunoglobulin"], ["12", "receptor"], ["13", "two-substrate enzyme"], ["14", "ion channel"], ["15", "DNA"],
      ["16", "G protein alpha subunit"], ["17", "membrane line"]]);
    expect(drawn[0].message).toBe("CDXML bioshape 11 (immunoglobulin) is drawn with ChemDraft's own outline for the type, which other programs may draw differently; it is saved back as the same bioshape when you export CDXML or CDX.");
    // Every other type stays a placeholder with its type-specific warning.
    const placeholders = result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn");
    expect(placeholders.map(typeOf)).toEqual([["18", "helix protein"]]);
    const document = requireDocument(result);
    for (const warning of [...drawn, ...placeholders]) expect(bioshapeObjects(document).map(object => object.id)).toContain(warning.sourceObjectId);
    for (const warning of drawn) expect(document.pages[0].objects.find(object => object.id === warning.sourceObjectId)?.type).toBe("graphic");
    for (const warning of placeholders) expect(document.pages[0].objects.find(object => object.id === warning.sourceObjectId)?.type).toBe("unknown-compatibility-object");
    expect(placeholders[0].message).toBe("CDXML bioshape 18 (helix protein) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX.");
  });

  it("says when a type is not drawn yet, and when the type is not one the format defines", () => {
    const result = openChemDraftPayload(undrawn);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn").map(warning => warning.message)).toEqual([
      "CDXML bioshape 21 (Golgi) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX.",
      "CDXML bioshape 22 (ribosome A) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX.",
      "CDXML bioshape 23 (unknown bioshape type \"Cylinder\") is shown as a placeholder box; ChemDraft does not recognize this bioshape type; it is saved back when you export CDXML or CDX."
    ]);
    const document = requireDocument(result);
    expect(placeholderBySourceId(document, "23").warning).toContain("unknown bioshape type \"Cylinder\"");
  });

  it("keeps the colors each bioshape names from the file's color table", () => {
    const document = requireDocument(openChemDraftPayload(common));
    expect(bySourceId(document, "11").compatibility?.unknown.cdxmlBioshapeColors).toEqual({ color: "#cc3333", bgcolor: "#3366cc" });
    expect(bySourceId(document, "16").compatibility?.unknown.cdxmlBioshapeColors).toEqual({ bgcolor: "#99cc66" });
    expect(bySourceId(document, "14").compatibility?.unknown.cdxmlBioshapeColors).toBeUndefined();
  });
});

describe("bioshape orientation", () => {
  it("places a bioshape by its oriented axes when it has no BoundingBox, and by the BoundingBox when it has one", () => {
    const document = requireDocument(openChemDraftPayload(oriented));
    // Center (150, 200); major axis to (190, 230); minor to (138, 216): half extents 40+12 and 30+16.
    expectFrameClose(frameOf(bySourceId(document, "31")), frame(98, 154, 202, 246));
    expect(frameOf(bySourceId(document, "32"))).toEqual(frame(260, 150, 360, 250));
    expect(frameOf(bySourceId(document, "33"))).toEqual(frame(400, 160, 470, 210));
    expectFrameClose(bioshapeFrame({ Center3D: "100 100 0", MajorAxisEnd3D: "130 100 0" }), frame(70, 70, 130, 130));
    expect(bioshapeFrame({ Tail3D: "100 340 0", Head3D: "400 340 0" })).toEqual({ ...frame(100, 340, 400, 340), height: 1 });
  });

  it.each(["CDXML", "CDX"] as const)("round-trips both forms through %s without ChemDraft data", format => {
    const document = requireDocument(openChemDraftPayload(oriented));
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    const written = writtenFile(output).bioshapes;
    expect(written.map(withoutId)).toEqual(bioshapeObjects(document).map(object => withoutId(rawAttributes(object))));
    const reopened = requireDocument(reopen(output));
    for (const [index, original] of bioshapeObjects(document).entries()) {
      const after = bioshapeObjects(reopened)[index];
      expectFrameClose(frameOf(after), frameOf(original));
      expect(withoutId(rawAttributes(after))).toEqual(withoutId(rawAttributes(original)));
    }
  });

  it("moves the axis points with the shape, keeping z", () => {
    const document = requireDocument(openChemDraftPayload(oriented));
    const moved = moveBy(document, bioshapeObjects(document).map(object => [object, cdxmlToCssPx(10), cdxmlToCssPx(-4)] as const));
    const output = exportDocumentToCdxml(moved, { embedNativePayload: false });
    expect(output.warnings).toEqual([]);
    const [axes, both] = writtenFile(output).bioshapes;
    expect(axes).toMatchObject({ Center3D: "160 196 0", MajorAxisEnd3D: "200 226 0", MinorAxisEnd3D: "148 212 0", RotationAngle: "37" });
    expect(both).toMatchObject({ BoundingBox: "270 146 370 246", Center3D: "320 196 0", MajorAxisEnd3D: "360 196 0", MinorAxisEnd3D: "320 226 0" });
    const reopened = requireDocument(openChemDraftPayload(output.contents));
    expectFrameClose(frameOf(bioshapeObjects(reopened)[0]), frame(108, 150, 212, 242));
  });
});

describe("bioshape export", () => {
  it.each([["CDXML", false], ["CDXML", true], ["CDX", false], ["CDX", true]] as const)(
    "writes every bioshape to visible %s (ChemDraft data embedded: %s) with its attributes, and reopens to the same objects", (format, embedded) => {
      const document = requireDocument(openChemDraftPayload(common));
      const before = bioshapeObjects(document);
      const output = exporters[format](document, embedded);
      expect(output.warnings).toEqual([]);
      const file = writtenFile(output);
      expect(file.bioshapes.map(withoutId)).toEqual(before.map(object => withoutId(rawAttributes(object))));
      // Fresh ids, by the writer's rules.
      expect(new Set(file.bioshapes.map(attributes => attributes.id)).size).toBe(before.length);
      for (const [index, attributes] of file.bioshapes.entries()) {
        const colors = before[index].compatibility?.unknown.cdxmlBioshapeColors as Record<string, string> | undefined;
        expect(file.colorAt(attributes.color)).toBe(colors?.color);
        expect(file.colorAt(attributes.bgcolor)).toBe(colors?.bgcolor);
      }
      const reopened = reopen(output);
      expect(reopened.source).toBe(embedded ? "native-payload" : "external-cdxml");
      const after = bioshapeObjects(requireDocument(reopened));
      expect(after).toHaveLength(before.length);
      for (const [index, original] of before.entries()) {
        expect(frameOf(after[index])).toEqual(frameOf(original));
        expect(withoutId(rawAttributes(after[index]))).toEqual(withoutId(rawAttributes(original)));
        expect(after[index].compatibility?.unknown.cdxmlBioshapeColors).toEqual(original.compatibility?.unknown.cdxmlBioshapeColors);
      }
    });

  it.each(["CDXML", "CDX"] as const)("shifts BoundingBox and every point of a moved bioshape in %s", format => {
    const document = requireDocument(openChemDraftPayload(common));
    const moved = moveBy(document, [bySourceId(document, "11"), bySourceId(document, "17")].map(object => [object, cdxmlToCssPx(22.5), cdxmlToCssPx(-9)] as const));
    const antibody = bySourceId(moved, "11");
    const membrane = bySourceId(moved, "17");
    const output = exporters[format](moved, false);
    expect(output.warnings).toEqual([]);
    const written = writtenFile(output).bioshapes;
    expect(written[0]).toMatchObject({ BoundingBox: "122.5 91 182.5 171", EnzymeReceptorSize: "12", NeckWidth: "6", LineWidth: "1.5" });
    expect(written[6]).toMatchObject({ BoundingBox: "122.5 321 422.5 341", Tail3D: "122.5 331 0", Head3D: "422.5 331 0", MembraneElementSize: "10" });
    // Unmoved shapes are written as they were.
    expect(written[1].BoundingBox).toBe("200 100 250 190");
    const reopened = requireDocument(reopen(output));
    expectFrameClose(frameOf(bioshapeObjects(reopened)[0]), frameOf(antibody));
    expectFrameClose(frameOf(bioshapeObjects(reopened)[6]), frameOf(membrane));
  });

  it("shifts p as well", () => {
    const document = requireDocument(openChemDraftPayload(`<CDXML><page id="1" BoundingBox="0 0 612 792">
      <bioshape id="5" BioShapeType="tRNA" p="150 160"/>
    </page></CDXML>`));
    bioshapeObjects(document)[0].x += cdxmlToCssPx(3);
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(writtenFile(output).bioshapes[0]).toMatchObject({ BioShapeType: "tRNA", p: "153 160" });
  });

  it("warns when a moved bioshape has a malformed position, or none at all", () => {
    const document = requireDocument(openChemDraftPayload(`<CDXML><page id="1" BoundingBox="0 0 612 792">
      <bioshape id="6" BioShapeType="Cloud" BoundingBox="not a box"/>
      <bioshape id="7" BioShapeType="Cloud"/>
    </page></CDXML>`));
    for (const object of bioshapeObjects(document)) object.x += 4;
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings.map(warning => warning.message)).toEqual([
      "CDXML export: bioshape 6 was moved, but its BoundingBox is malformed and is written unmoved.",
      "CDXML export: bioshape 7 was moved, but it has no position of its own to move; it is written where the file had it."
    ]);
    expect(writtenFile(output).bioshapes.map(withoutId)).toEqual([{ BioShapeType: "Cloud", BoundingBox: "not a box" }, { BioShapeType: "Cloud" }]);
  });

  it.each(["CDXML", "CDX"] as const)("rewrites color and bgcolor through the color table after a recolor in %s", format => {
    const document = requireDocument(openChemDraftPayload(common));
    const receptor = bySourceId(document, "12");
    const channel = bySourceId(document, "14");
    // What the color command sets on an object with no style of its own.
    receptor.style = { ...receptor.style, color: "#aa2222", strokeColor: "#aa2222", fillColor: "#aa2222" };
    channel.style = { ...channel.style, strokeColor: "#225588" };
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    const file = writtenFile(output);
    expect(file.colorAt(file.bioshapes[1].color)).toBe("#aa2222");
    expect(file.colorAt(file.bioshapes[1].bgcolor)).toBe("#aa2222");
    expect(file.colorAt(file.bioshapes[3].color)).toBe("#225588");
    expect(file.bioshapes[3].bgcolor).toBeUndefined();
    // The other shapes keep their colors.
    expect(file.colorAt(file.bioshapes[0].color)).toBe("#cc3333");
    expect(file.colorAt(file.bioshapes[0].bgcolor)).toBe("#3366cc");
    const reopened = requireDocument(reopen(output));
    expect(bioshapeObjects(reopened)[1].compatibility?.unknown.cdxmlBioshapeColors).toEqual({ color: "#aa2222", bgcolor: "#aa2222" });
    expect(bioshapeObjects(reopened)[3].compatibility?.unknown.cdxmlBioshapeColors).toEqual({ color: "#225588" });
  });

  it("warns that a resize or rotation is not written, and keeps the shape centered where it stands", () => {
    const document = requireDocument(openChemDraftPayload(undrawn));
    const golgi = bySourceId(document, "21");
    golgi.x -= cdxmlToCssPx(10); golgi.width += cdxmlToCssPx(20);
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([{ code: "cdxml.bioshape_transform_not_written", sourceObjectId: golgi.id,
      message: "CDXML export: bioshape 21 was resized or rotated in ChemDraft; it is written at its original size and orientation, centered where it now stands." }]);
    expect(writtenFile(output).bioshapes[0].BoundingBox).toBe("80 90 170 150");
  });

  it("writes undrawn and unknown types back to CDXML, and says when CDX cannot store a type", () => {
    const document = requireDocument(openChemDraftPayload(undrawn));
    const cdxml = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(cdxml.warnings).toEqual([]);
    expect(writtenFile(cdxml).bioshapes.map(attributes => attributes.BioShapeType)).toEqual(["Golgi", "RibosomeA", "Cylinder"]);
    const cdx = exportDocumentToCdx(document, { embedNativePayload: false });
    expect(writtenFile(cdx).bioshapes.map(attributes => attributes.BioShapeType)).toEqual(["Golgi", "RibosomeA", undefined]);
    expect(writtenFile(cdx).bioshapes[2].BoundingBox).toBe("280 90 330 160");
    expect(cdx.warnings).toContainEqual({ code: "cdxml.bioshape_type_not_written", sourceObjectId: bySourceId(document, "23").id,
      message: "CDX export: bioshape 23 has unknown bioshape type \"Cylinder\", which binary CDX cannot store; the bioshape is written without its type." });
    expect(cdx.warnings.filter(warning => warning.code === "cdxml.unknown_objects_not_saved")).toEqual([]);
  });

  it("keeps a bioshape inside a group, and leaves bioshapes out of the not-saved warning", () => {
    const document = requireDocument(openChemDraftPayload(cdxmlFixtures["unknown-objects-in-group.cdxml"]));
    for (const format of ["CDXML", "CDX"] as const) {
      const output = exporters[format](document, false);
      expect(writtenFile(output).bioshapes.map(attributes => attributes.BoundingBox)).toEqual(["300 240 360 320", "380 250 420 300"]);
      // Still inside their group: its direct children, not merely somewhere in the file.
      const groupedBoxes = "bytes" in output
        ? cdxElements(readCdx(output.bytes), "group").map(group => group.kids.filter(kid => kid.name === "bioshape").map(kid => kid.attrs.BoundingBox))
        : xmlElements(parseCdxml(output.contents), "group").map(group => group.children.flatMap(node => {
          const child = elementView(node);
          return child?.name === "bioshape" ? [child.attributes.BoundingBox] : [];
        }));
      expect(groupedBoxes).toEqual([["300 240 360 320", "380 250 420 300"]]);
      expect(output.warnings.filter(warning => warning.code === "cdxml.unknown_objects_not_saved")).toEqual([{ code: "cdxml.unknown_objects_not_saved",
        message: "1 unrecognized object from the original file was not saved (ids eo1)." }]);
      expect(output.warnings.filter(warning => warning.code === "cdxml.object_export_unsupported").map(warning => warning.message))
        .toEqual(["Unrecognized <embeddedobject> object eo1 from the original file was not saved: this file has no embedded ChemDraft data."]);
    }
  });
});

describe("bioshape children", () => {
  const source = `<CDXML><page id="1" BoundingBox="0 0 612 792">
    <bioshape id="41" BioShapeType="Receptor" BoundingBox="100 100 150 180">
      <objecttag id="42" Name="label" TagType="String" Value="receptor A"/>
      <t id="43" p="110 190"><s font="3" size="10" face="0">note</s></t>
    </bioshape>
  </page></CDXML>`;

  it.each([["CDXML", false], ["CDXML", true], ["CDX", false]] as const)("keeps object tags and reports any other child in %s (embedded: %s)", (format, embedded) => {
    const document = requireDocument(openChemDraftPayload(source));
    const shape = bioshapeObjects(document)[0];
    const output = exporters[format](document, embedded);
    expect(output.warnings.filter(warning => warning.code === "cdxml.bioshape_children_not_written")).toEqual([{
      code: "cdxml.bioshape_children_not_written", sourceObjectId: shape.id,
      message: `${format} export: bioshape 41 contains <t> that a bioshape cannot hold; it is not written to the visible file${embedded
        ? " (the embedded ChemDraft data keeps them)." : " and not saved: this file has no embedded ChemDraft data."}`
    }]);
    const reopened = requireDocument(embedded ? openChemDraftPayload((output as { contents: string }).contents.replace(/<objecttag Name="org\.chemdraft\/[^>]*\/>/g, ""))
      : reopen(output));
    const children = rawElement(bioshapeObjects(reopened)[0]).children.flatMap(node => {
      const element = elementView(node);
      return element ? [element] : [];
    });
    expect(children.map(child => child.name)).toEqual(["objecttag"]);
    expect(children[0].attributes).toMatchObject({ Name: "label", Value: "receptor A" });
    expect(children[0].attributes.id).not.toBe("42");
  });

  it("moves an object tag's own position with the shape", () => {
    const document = requireDocument(openChemDraftPayload(`<CDXML><page id="1" BoundingBox="0 0 612 792">
      <bioshape id="41" BioShapeType="Receptor" BoundingBox="100 100 150 180"><objecttag id="42" Name="label" TagType="String" Value="x" p="100 90"/></bioshape>
    </page></CDXML>`));
    const moved = moveBy(document, [[bioshapeObjects(document)[0], cdxmlToCssPx(5), 0]]);
    const output = exportDocumentToCdxml(moved, { embedNativePayload: false });
    expect(output.warnings).toEqual([]);
    const tags = xmlElements(xmlElements(parseCdxml(output.contents), "bioshape").flatMap(element => element.children), "objecttag");
    expect(tags.map(tag => tag.attributes.p)).toEqual(["105 90"]);
  });
});

describe("a byte-authored binary CDX bioshape, without a native envelope", () => {
  // Little-endian object/property format as in importedUnknownObjects.test.ts. Binary rectangles are
  // top/left/bottom/right. Our own synthetic bytes, not a file produced by another program.
  const u16 = (value: number) => [value & 255, value >>> 8 & 255];
  const u32 = (value: number) => [...u16(value), ...u16(value >>> 16)];
  const ascii = (text: string) => [...new TextEncoder().encode(text)];
  const header = [...ascii("VjCD0100"), 4, 3, 2, 1, ...Array(10).fill(0)];
  const property = (tag: number, bytes: number[]) => [...u16(tag), ...u16(bytes.length), ...bytes];
  const object = (tag: number, id: number, ...inner: number[][]) => [...u16(tag), ...u32(id), ...inner.flat(), 0, 0];
  const coord = (value: number) => u32(Math.round(value * 65536));
  const rectangle = (top: number, left: number, bottom: number, right: number) => property(0x0204, [top, left, bottom, right].flatMap(coord));

  const bytes = new Uint8Array([...header, ...object(0x8000, 0,
    object(0x8001, 1, rectangle(0, 0, 612, 792),
      object(0x8025, 11, property(0x0AC0, u16(7)), rectangle(40, 100, 100, 180), property(0x0AC1, coord(12)), property(0x0AC2, coord(5.5))),
      object(0x8025, 12, property(0x0AC0, u16(99)), rectangle(150, 220, 170, 400))))]);

  it("draws the antibody and imports the unknown type as a placeholder, each with its type named", () => {
    const result = importCdx(bytes);
    expect(result.warnings.filter(warning => warning.code === "cdxml.object_import_unsupported")).toEqual([]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_drawn_approximation").map(warning => warning.message)).toEqual([
      "CDX bioshape 11 (immunoglobulin) is drawn with ChemDraft's own outline for the type, which other programs may draw differently; it is saved back as the same bioshape when you export CDXML or CDX."
    ]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn").map(warning => warning.message)).toEqual([
      "CDX bioshape 12 (unknown bioshape type \"99\") is shown as a placeholder box; ChemDraft does not recognize this bioshape type; it is saved back when you export CDXML or CDX."
    ]);
    const document = requireDocument(result);
    expect(frameOf(drawnBySourceId(document, "11"))).toEqual(frame(100, 40, 180, 100));
    expect(rawAttributes(bySourceId(document, "11"))).toMatchObject({ BioShapeType: "Immunoglobin", EnzymeReceptorSize: "12", NeckWidth: "5.5" });
    placeholderBySourceId(document, "12");
  });

  it("writes both back to binary CDX without ChemDraft data", () => {
    const document = requireDocument(importCdx(bytes));
    const output = exportDocumentToCdx(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([]);
    expect(writtenFile(output).bioshapes.map(withoutId)).toEqual([
      { BioShapeType: "Immunoglobin", BoundingBox: "100 40 180 100", EnzymeReceptorSize: "12", NeckWidth: "5.5" },
      { BioShapeType: "99", BoundingBox: "220 150 400 170" }
    ]);
  });
});

describe("a bioshape from embedded data an older ChemDraft wrote", () => {
  /**
   * Hand-built: what the import before bioshape write-back stored in ChemDraft data. The placeholder
   * stood at its BoundingBox, else a 1x1 box at p, else a 1x1 box at the origin, and no import frame
   * was recorded.
   */
  function legacyDocument(): ChemDraftDocument {
    const document = requireDocument(openChemDraftPayload(oriented));
    // Only placeholders: an older ChemDraft drew no bioshape, so its data holds no drawn one.
    for (const object of bioshapeObjects(document).filter(object => !isDrawn(object))) {
      const box = rawAttributes(object).BoundingBox?.split(" ").map(Number);
      Object.assign(object, box ? frame(box[0], box[1], box[2], box[3]) : { x: 0, y: 0, width: 1, height: 1 });
      const { cdxmlBioshapeFrame: _recorded, ...unknown } = object.compatibility!.unknown;
      object.compatibility = { ...object.compatibility!, unknown };
    }
    return document;
  }

  it("records the import frame on a fresh import", () => {
    const document = requireDocument(openChemDraftPayload(oriented));
    for (const object of bioshapeObjects(document)) expect(object.compatibility?.unknown.cdxmlBioshapeFrame).toEqual(frameOf(object));
  });

  it.each(["CDXML", "CDX"] as const)("writes an untouched axis-only bioshape back to %s with its points unchanged and no warning", format => {
    const saved = exportDocumentToCdxml(legacyDocument(), { embedNativePayload: true });
    expect(saved.warnings).toEqual([]);
    const reopened = openChemDraftPayload(saved.contents);
    expect(reopened.source).toBe("native-payload");
    const document = requireDocument(reopened);
    const axes = bySourceId(document, "31");
    expect(frameOf(axes)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(axes.compatibility?.unknown.cdxmlBioshapeFrame).toBeUndefined();
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    expect(writtenFile(output).bioshapes.map(withoutId)).toEqual(bioshapeObjects(document).map(object => withoutId(rawAttributes(object))));
    expect(writtenFile(output).bioshapes[0]).toMatchObject({ Center3D: "150 200 0", MajorAxisEnd3D: "190 230 0", MinorAxisEnd3D: "138 216 0" });
  });

  it("does not read a legacy placeholder's frame as a move or resize", () => {
    const document = legacyDocument();
    for (const object of bioshapeObjects(document).filter(object => !isDrawn(object))) object.x += 7;
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([]);
    expect(writtenFile(output).bioshapes.map(withoutId)).toEqual(bioshapeObjects(document).map(object => withoutId(rawAttributes(object))));
  });
});

describe("a bioshape inside a molecule fragment", () => {
  const source = `<CDXML><page id="1" BoundingBox="0 0 612 792">
    <fragment id="50">
      <n id="51" p="100 100"/>
      <n id="52" p="114 108"/>
      <b id="53" B="51" E="52"/>
      <bioshape id="54" BioShapeType="Receptor" BoundingBox="200 100 250 190" NeckWidth="6"/>
    </fragment>
  </page></CDXML>`;

  function molecules(document: ChemDraftDocument) {
    return document.pages[0].objects.filter(object => object.type === "molecule");
  }

  it("imports both the molecule and the bioshape, warning about the bioshape", () => {
    const result = openChemDraftPayload(source);
    const document = requireDocument(result);
    expect(molecules(document)).toHaveLength(1);
    expect(molecules(document)[0]).toMatchObject({ atoms: [{}, {}] });
    const shape = drawnBySourceId(document, "54");
    expect(frameOf(shape)).toEqual(frame(200, 100, 250, 190));
    expect(result.warnings.filter(warning => warning.code.startsWith("cdxml.bioshape"))).toEqual([{ code: "cdxml.bioshape_drawn_approximation", sourceObjectId: shape.id,
      message: "CDXML bioshape 54 (receptor) is drawn with ChemDraft's own outline for the type, which other programs may draw differently; it is saved back as the same bioshape when you export CDXML or CDX." }]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.object_import_unsupported")).toEqual([]);
  });

  it.each([["CDXML", false], ["CDXML", true], ["CDX", false], ["CDX", true]] as const)(
    "round-trips the bioshape through %s (ChemDraft data embedded: %s)", (format, embedded) => {
      const document = requireDocument(openChemDraftPayload(source));
      const output = exporters[format](document, embedded);
      expect(output.warnings.filter(warning => warning.code.startsWith("cdxml.bioshape") || warning.code === "cdxml.unknown_objects_not_saved")).toEqual([]);
      expect(writtenFile(output).bioshapes.map(withoutId)).toEqual([{ BioShapeType: "Receptor", BoundingBox: "200 100 250 190", NeckWidth: "6" }]);
      const reopened = reopen(output);
      expect(reopened.source).toBe(embedded ? "native-payload" : "external-cdxml");
      const after = requireDocument(reopened);
      expect(molecules(after)).toHaveLength(1);
      expect(bioshapeObjects(after)).toHaveLength(1);
      expect(frameOf(bioshapeObjects(after)[0])).toEqual(frame(200, 100, 250, 190));
      expect(withoutId(rawAttributes(bioshapeObjects(after)[0]))).toEqual({ BioShapeType: "Receptor", BoundingBox: "200 100 250 190", NeckWidth: "6" });
    });
});

describe("bioshape recolor with shorthand colors", () => {
  it.each(["CDXML", "CDX"] as const)("writes a shorthand or #-less color the color setter accepts in %s", format => {
    const document = requireDocument(openChemDraftPayload(common));
    const receptor = bySourceId(document, "12");
    // The helix protein is a placeholder: the color command sets its `color`.
    const helix = placeholderBySourceId(document, "18");
    receptor.style = { ...receptor.style, strokeColor: "#A22", fillColor: "3c9" };
    helix.style = { ...helix.style, color: " #258 " };
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    const file = writtenFile(output);
    expect(file.colorAt(file.bioshapes[1].color)).toBe("#aa2222");
    expect(file.colorAt(file.bioshapes[1].bgcolor)).toBe("#33cc99");
    expect(file.colorAt(file.bioshapes[7].color)).toBe("#225588");
    expect(file.colorAt(file.bioshapes[0].color)).toBe("#cc3333");
  });
});

/** Resize as the app does (resizeGraphicObjectDataForFrame): every node scaled about the old centre onto the new frame. */
function resizeTo(object: GraphicObject, next: { x: number; y: number; width: number; height: number }) {
  const sx = next.width / object.width, sy = next.height / object.height;
  const oldCentre = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
  const newCentre = { x: next.x + next.width / 2, y: next.y + next.height / 2 };
  const map = (point?: { x: number; y: number }) => point && { x: newCentre.x + (point.x - oldCentre.x) * sx, y: newCentre.y + (point.y - oldCentre.y) * sy };
  object.data = { ...object.data, pathNodes: object.data.pathNodes!.map(node => ({ point: map(node.point)!,
    ...(node.inControl ? { inControl: map(node.inControl) } : {}), ...(node.outControl ? { outControl: map(node.outControl) } : {}) })) };
  Object.assign(object, next);
}

function svgPaths(fragments: readonly PageSvgFragment[]): string[] {
  return fragments.flatMap(fragment => fragment.kind !== "element" ? []
    : [...(fragment.tag === "path" && typeof fragment.attrs.d === "string" ? [fragment.attrs.d] : []), ...svgPaths(fragment.children)]);
}

/**
 * The SVG path of closed Bezier nodes, segment for segment, as a closed path is drawn: what the drawn
 * outline is checked against. The art engine's own serializer draws the app; this is the test's
 * independent statement of the expected path.
 */
function bioshapeNodesPathD(nodes: readonly BioshapePathNode[]): string {
  if (nodes.length === 0) return "";
  const pair = (point: { x: number; y: number }) => `${point.x} ${point.y}`;
  const segment = (from: BioshapePathNode, to: BioshapePathNode) => from.outControl || to.inControl
    ? `C ${pair(from.outControl ?? from.point)} ${pair(to.inControl ?? to.point)} ${pair(to.point)}`
    : `L ${pair(to.point)}`;
  const commands = [`M ${pair(nodes[0].point)}`];
  for (let index = 1; index < nodes.length; index += 1) commands.push(segment(nodes[index - 1], nodes[index]));
  const last = nodes[nodes.length - 1];
  if (last.outControl || nodes[0].inControl) commands.push(segment(last, nodes[0]));
  commands.push("Z");
  return commands.join(" ");
}

/** The numbers of an SVG path, in order. */
function pathNumbers(pathD: string): number[] {
  return (pathD.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
}

describe("drawn bioshapes", () => {
  const drawnTypes = ["Immunoglobin", "Receptor", "1SubstrateEnzyme", "2SubstrateEnzyme", "GProteinAlpha", "GProteinBeta", "GProteinGamma", "Cloud"];

  it("imports each of the eight drawn types as a native closed path, with no placeholder", () => {
    const result = openChemDraftPayload(drawnFixture);
    const document = requireDocument(result);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn")).toEqual([]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_drawn_approximation")).toHaveLength(12);
    const shapes = bioshapeObjects(document);
    expect(shapes).toHaveLength(12);
    expect(new Set(shapes.map(object => rawAttributes(object).BioShapeType))).toEqual(new Set(drawnTypes));
    for (const object of shapes) {
      expect(object).toMatchObject({ type: "graphic", graphicKind: "path", style: { source: "cdxml-bioshape" }, data: { artPathKind: "bezier", pathClosed: true } });
      const graphic = object as GraphicObject;
      expect(graphic.data.pathNodes!.length).toBeGreaterThanOrEqual(3);
      // The outline fills its own frame.
      for (const node of graphic.data.pathNodes!) {
        expect(node.point.x).toBeGreaterThanOrEqual(graphic.x - 1e-9);
        expect(node.point.x).toBeLessThanOrEqual(graphic.x + graphic.width + 1e-9);
        expect(node.point.y).toBeGreaterThanOrEqual(graphic.y - 1e-9);
        expect(node.point.y).toBeLessThanOrEqual(graphic.y + graphic.height + 1e-9);
      }
    }
  });

  it("takes frame, colors, line width and rotation from the file", () => {
    const document = requireDocument(openChemDraftPayload(common));
    const antibody = drawnBySourceId(document, "11");
    expect(frameOf(antibody)).toEqual(frame(100, 100, 160, 180));
    expect(antibody.rotation).toBe(0);
    expect(antibody.style).toEqual({ source: "cdxml-bioshape", strokeColor: "#cc3333", fillColor: "#3366cc", strokeWidth: cdxmlToCssPx(1.5) });
    expect(antibody.data.pathNodes).toEqual(translateBioshapeNodes(bioshapeOutline("Immunoglobin",
      { width: antibody.width, height: antibody.height, neckWidth: cdxmlToCssPx(6) }), { x: antibody.x, y: antibody.y }));
    // No bgcolor: filled white; no color: drawn black; default line width one point.
    const receptor = drawnBySourceId(document, "12");
    expect(receptor.style).toMatchObject({ strokeColor: "#3366cc", fillColor: "#ffffff", strokeWidth: cdxmlToCssPx(1) });
    expect(drawnBySourceId(document, "16").style).toMatchObject({ strokeColor: "#000000", fillColor: "#99cc66", strokeWidth: cdxmlToCssPx(1) });
    expect(antibody.compatibility?.unknown.cdxmlBioshapeColors).toEqual({ color: "#cc3333", bgcolor: "#3366cc" });

    const drawn = requireDocument(openChemDraftPayload(drawnFixture));
    // A box with a RotationAngle: the box is the area the shape occupies, so it is not turned, and the note says so.
    const gamma = drawnBySourceId(drawn, "74");
    expect(frameOf(gamma)).toEqual(frame(40, 400, 100, 420));
    expect(gamma.rotation).toBe(0);
    expect(gamma.compatibility?.warnings[0].message).toBe("CDXML bioshape 74 (G protein gamma subunit) is drawn with ChemDraft's own outline for the type, which other programs may draw differently; its RotationAngle is not applied, since its BoundingBox already gives the area it occupies; it is saved back as the same bioshape when you export CDXML or CDX.");
    // Oriented axes: an unrotated frame centred on Center3D, turned to the major axis.
    const turned = drawnBySourceId(drawn, "71");
    expectFrameClose(frameOf(turned), frame(80, 290, 160, 350));
    expect(turned.rotation).toBeCloseTo(53.130102, 5);
    const reversed = drawnBySourceId(drawn, "72");
    expectFrameClose(frameOf(reversed), frame(250, 300, 350, 340));
    expect(reversed.rotation).toBe(180);
    // Minor axis on the other side: the outline is drawn mirrored in its frame.
    const mirrored = drawnBySourceId(drawn, "73");
    expectFrameClose(frameOf(mirrored), frame(410, 290, 490, 350));
    expect(mirrored.rotation).toBe(-90);
    expect(mirrored.data.pathNodes).toEqual(translateBioshapeNodes(bioshapeOutline("Immunoglobin",
      { width: mirrored.width, height: mirrored.height, mirrored: true }), { x: mirrored.x, y: mirrored.y }));
  });

  it("keeps undrawn types, and a drawn type with no area to draw in, as placeholders with their warning", () => {
    const result = openChemDraftPayload(`<CDXML><page id="1" BoundingBox="0 0 612 792">
      <bioshape id="81" BioShapeType="Cloud" p="150 160"/>
      <bioshape id="82" BioShapeType="Receptor" Head3D="100 340 0" Tail3D="400 340 0"/>
      <bioshape id="83" BioShapeType="Golgi" BoundingBox="80 90 170 150"/>
    </page></CDXML>`);
    const document = requireDocument(result);
    expect(bioshapeObjects(document).map(object => object.type)).toEqual(["unknown-compatibility-object", "unknown-compatibility-object", "unknown-compatibility-object"]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn").map(warning => warning.message)).toEqual([
      "CDXML bioshape 81 (cloud) is shown as a placeholder box; the file gives it no box or axes to draw it in; it is saved back when you export CDXML or CDX.",
      "CDXML bioshape 82 (receptor) is shown as a placeholder box; the file gives it no box or axes to draw it in; it is saved back when you export CDXML or CDX.",
      "CDXML bioshape 83 (Golgi) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX."
    ]);
    for (const object of bioshapeObjects(requireDocument(openChemDraftPayload(undrawn)))) expect(object.type).toBe("unknown-compatibility-object");
  });

  it.each([["CDXML", false], ["CDXML", true], ["CDX", false], ["CDX", true]] as const)(
    "writes every drawn bioshape back to %s (ChemDraft data embedded: %s) as it was, and reopens to the same drawing", (format, embedded) => {
      const document = requireDocument(openChemDraftPayload(drawnFixture));
      const before = bioshapeObjects(document) as GraphicObject[];
      const output = exporters[format](document, embedded);
      expect(output.warnings).toEqual([]);
      const file = writtenFile(output);
      expect(file.bioshapes.map(withoutId)).toEqual(before.map(object => withoutId(rawAttributes(object))));
      const after = bioshapeObjects(requireDocument(reopen(output))) as GraphicObject[];
      expect(after).toHaveLength(before.length);
      for (const [index, original] of before.entries()) {
        expect(after[index].type).toBe("graphic");
        expectFrameClose(frameOf(after[index]), frameOf(original));
        expect(after[index].rotation).toBeCloseTo(original.rotation, 9);
        expect(after[index].style).toEqual(original.style);
        expect(after[index].data.pathNodes!.length).toBe(original.data.pathNodes!.length);
        for (const [nodeIndex, node] of after[index].data.pathNodes!.entries()) {
          expect(node.point.x).toBeCloseTo(original.data.pathNodes![nodeIndex].point.x, 6);
          expect(node.point.y).toBeCloseTo(original.data.pathNodes![nodeIndex].point.y, 6);
        }
      }
    });

  it.each(["CDXML", "CDX"] as const)("writes a moved and recolored drawn bioshape back to %s with its new place and colors", format => {
    const imported = requireDocument(openChemDraftPayload(drawnFixture));
    const importedCloud = drawnBySourceId(imported, "68"), importedAntibody = drawnBySourceId(imported, "61");
    importedCloud.style = { ...importedCloud.style, strokeColor: "#aa2222", fillColor: "#33c" };
    importedAntibody.style = { ...importedAntibody.style, fillColor: "#225588" };
    const document = moveBy(imported, [[importedAntibody, cdxmlToCssPx(10), cdxmlToCssPx(-5)],
      [drawnBySourceId(imported, "71"), cdxmlToCssPx(-20), cdxmlToCssPx(4)]]);
    const antibody = drawnBySourceId(document, "61");
    const turned = drawnBySourceId(document, "71");
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    const file = writtenFile(output);
    const [writtenAntibody, , , , , , , writtenCloud, writtenTurned] = file.bioshapes;
    expect(writtenAntibody).toMatchObject({ BioShapeType: "Immunoglobin", BoundingBox: "50 35 110 115", NeckWidth: "8", LineWidth: "2" });
    expect(file.colorAt(writtenAntibody.color)).toBe("#cc3333");
    expect(file.colorAt(writtenAntibody.bgcolor)).toBe("#225588");
    expect(writtenTurned).toMatchObject({ Center3D: "100 324 0", MajorAxisEnd3D: "124 356 0", MinorAxisEnd3D: "76 342 0", RotationAngle: "53" });
    expect(writtenCloud.BoundingBox).toBe("260 160 360 220");
    expect(file.colorAt(writtenCloud.color)).toBe("#aa2222");
    expect(file.colorAt(writtenCloud.bgcolor)).toBe("#3333cc");
    // Untouched shapes keep their colors as the file had them: an unstated color stays unstated.
    expect(file.bioshapes[1].color).toBeUndefined();
    expect(file.bioshapes[1].bgcolor).toBeUndefined();
    const reopened = requireDocument(reopen(output));
    expect(frameOf(drawnBySourceId(reopened, file.bioshapes[0].id))).toBeDefined();
    const after = bioshapeObjects(reopened) as GraphicObject[];
    expectFrameClose(frameOf(after[0]), frameOf(antibody));
    expect(after[0].style).toMatchObject({ strokeColor: "#cc3333", fillColor: "#225588" });
    expect(after[7].style).toMatchObject({ strokeColor: "#aa2222", fillColor: "#3333cc" });
    expectFrameClose(frameOf(after[8]), frameOf(turned));
    expect(after[8].rotation).toBeCloseTo(turned.rotation, 9);
  });

  it("deletes: a removed drawn bioshape is not written", () => {
    const document = requireDocument(openChemDraftPayload(drawnFixture));
    const removed = drawnBySourceId(document, "62");
    document.pages[0].objects = document.pages[0].objects.filter(object => object.id !== removed.id);
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([]);
    const written = writtenFile(output).bioshapes;
    expect(written).toHaveLength(11);
    expect(written.map(attributes => attributes.BoundingBox)).not.toContain("130 40 180 130");
    expect(written.filter(attributes => attributes.BioShapeType === "Receptor")).toHaveLength(1);
  });

  it.each(["CDXML", "CDX"] as const)("keeps drawn bioshapes grouped through %s", format => {
    const document = requireDocument(openChemDraftPayload(drawnFixture));
    const members = [drawnBySourceId(document, "61"), drawnBySourceId(document, "62")];
    const group: GroupObject = { id: "group_bioshapes", type: "group", x: members[0].x, y: members[0].y,
      width: members[1].x + members[1].width - members[0].x, height: members[1].y + members[1].height - members[0].y,
      rotation: 0, style: {}, childObjectIds: members.map(member => member.id) };
    document.pages[0].objects.push(group);
    const checked = parseDocument(JSON.parse(serializeDocument(document)));
    const output = exporters[format](checked, false);
    expect(output.warnings).toEqual([]);
    const grouped = "bytes" in output
      ? cdxElements(readCdx(output.bytes), "group").map(element => element.kids.filter(kid => kid.name === "bioshape").map(kid => kid.attrs.BioShapeType))
      : xmlElements(parseCdxml(output.contents), "group").map(element => element.children.flatMap(node => {
        const child = elementView(node);
        return child?.name === "bioshape" ? [child.attributes.BioShapeType] : [];
      }));
    expect(grouped).toEqual([["Immunoglobin", "Receptor"]]);
    const reopened = requireDocument(reopen(output));
    const reopenedGroup = reopened.pages[0].objects.find((object): object is GroupObject => object.type === "group");
    expect(reopenedGroup?.childObjectIds.map(id => reopened.pages[0].objects.find(object => object.id === id)?.type)).toEqual(["graphic", "graphic"]);
  });

  it("survives a save as a ChemDraft document and reopen, and exports the same afterwards", () => {
    const imported = requireDocument(openChemDraftPayload(drawnFixture));
    drawnBySourceId(imported, "64").style.strokeColor = "#225588";
    const document = moveBy(imported, [[drawnBySourceId(imported, "63"), 12, -3]]);
    const reopened = parseDocument(JSON.parse(serializeDocument(document)));
    expect(bioshapeObjects(reopened)).toEqual(bioshapeObjects(document));
    const first = exportDocumentToCdxml(document, { embedNativePayload: false });
    const second = exportDocumentToCdxml(reopened, { embedNativePayload: false });
    expect(second.warnings).toEqual(first.warnings);
    expect(writtenFile(second).bioshapes).toEqual(writtenFile(first).bioshapes);
    expect(writtenFile(second).bioshapes[2].BoundingBox).toBe("219 47.75 299 107.75");
  });

  it("draws the same path on the canvas and in SVG export", () => {
    const document = requireDocument(openChemDraftPayload(drawnFixture));
    const plan = planPageSvgRender(document.pages[0]);
    for (const object of bioshapeObjects(document) as GraphicObject[]) {
      // The canvas plans the art in local coordinates and places it at (x, y); SVG and PDF plan it in page coordinates.
      const canvas = planNativeArtVisual(object, { coordinateSpace: "local" });
      const page = planNativeArtVisual(object, { coordinateSpace: "page" });
      expect(canvas.capabilities.supportsFill).toBe(true);
      expect(page.fill.color).toBe(object.style.fillColor);
      expect(page.stroke.color).toBe(object.style.strokeColor);
      const local = pathNumbers(canvas.pathD!);
      const placed = pathNumbers(page.pathD!);
      expect(local).toHaveLength(placed.length);
      local.forEach((value, index) => expect(value + (index % 2 === 0 ? object.x : object.y)).toBeCloseTo(placed[index], 3));
      // The page path is the outline's own path, and the SVG export draws exactly it.
      const outline = pathNumbers(bioshapeNodesPathD(object.data.pathNodes!));
      expect(placed).toHaveLength(outline.length);
      placed.forEach((value, index) => expect(value).toBeCloseTo(outline[index], 2));
      const layer = plan.fragments.filter(fragment => fragment.kind === "element" && fragment.attrs["data-object-id"] === object.id);
      expect(layer.length).toBeGreaterThan(0);
      expect(svgPaths(layer)).toContain(page.pathD);
      // SVG turns it about its frame centre by its rotation, as the canvas does.
      const transforms = JSON.stringify(layer).match(/rotate\(([-\d.]+) ([-\d.]+) ([-\d.]+)\)/);
      if (object.rotation === 0) expect(transforms).toBeNull();
      else {
        expect(Number(transforms![1])).toBeCloseTo(object.rotation, 3);
        expect(Number(transforms![2])).toBeCloseTo(object.x + object.width / 2, 3);
        expect(Number(transforms![3])).toBeCloseTo(object.y + object.height / 2, 3);
      }
    }
  });

  it("draws a resized bioshape scaled to its new frame, and writes it at its original size with a warning", () => {
    const document = requireDocument(openChemDraftPayload(drawnFixture));
    const receptor = drawnBySourceId(document, "62");
    const original = frameOf(receptor);
    resizeTo(receptor, { x: receptor.x - 10, y: receptor.y, width: receptor.width + 20, height: receptor.height * 1.5 });
    // Every node followed the frame: the drawing is the outline stretched to the new frame.
    const page = planNativeArtVisual(receptor, { coordinateSpace: "page" });
    const outline = bioshapeOutline("Receptor", { width: original.width, height: original.height, neckWidth: cdxmlToCssPx(10), pocketWidth: cdxmlToCssPx(18) });
    const sx = receptor.width / original.width, sy = receptor.height / original.height;
    const stretched = outline.map(node => ({ point: { x: receptor.x + node.point.x * sx, y: receptor.y + node.point.y * sy },
      ...(node.inControl ? { inControl: { x: receptor.x + node.inControl.x * sx, y: receptor.y + node.inControl.y * sy } } : {}),
      ...(node.outControl ? { outControl: { x: receptor.x + node.outControl.x * sx, y: receptor.y + node.outControl.y * sy } } : {}) }));
    pathNumbers(page.pathD!).forEach((value, index) => expect(value).toBeCloseTo(pathNumbers(bioshapeNodesPathD(stretched))[index], 2));
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([{ code: "cdxml.bioshape_transform_not_written", sourceObjectId: receptor.id,
      message: "CDXML export: bioshape 62 was resized or rotated in ChemDraft; it is written at its original size and orientation, centered where it now stands." }]);
    // The centre stayed put horizontally and moved down by half the added height.
    expect(writtenFile(output).bioshapes[1].BoundingBox).toBe(`130 ${40 + 45 / 2} 180 ${130 + 45 / 2}`);
  });

  it("warns when a drawn bioshape is turned, and not when it keeps the file's own rotation", () => {
    const document = requireDocument(openChemDraftPayload(drawnFixture));
    const turned = drawnBySourceId(document, "71");
    expect(exportDocumentToCdxml(document, { embedNativePayload: false }).warnings).toEqual([]);
    turned.rotation += 15;
    expect(exportDocumentToCdxml(document, { embedNativePayload: false }).warnings).toEqual([{ code: "cdxml.bioshape_transform_not_written", sourceObjectId: turned.id,
      message: "CDXML export: bioshape 71 was resized or rotated in ChemDraft; it is written at its original size and orientation, centered where it now stands." }]);
    // A full turn more is the same orientation.
    turned.rotation += 345;
    expect(exportDocumentToCdxml(document, { embedNativePayload: false }).warnings).toEqual([]);
  });

  it("warns when the outline's own nodes were edited", () => {
    const document = requireDocument(openChemDraftPayload(drawnFixture));
    const enzyme = drawnBySourceId(document, "63");
    enzyme.data = { ...enzyme.data, pathNodes: enzyme.data.pathNodes!.map((node, index) => index === 2 ? { ...node, point: { x: node.point.x + 6, y: node.point.y } } : node) };
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([{ code: "cdxml.bioshape_outline_not_written", sourceObjectId: enzyme.id,
      message: "CDXML export: the outline of bioshape 63 was edited in ChemDraft; it is written as the bioshape type it was, which other programs draw with their own outline." }]);
    expect(writtenFile(output).bioshapes[2]).toMatchObject({ BioShapeType: "1SubstrateEnzyme", BoundingBox: "210 50 290 110" });
  });
});

/** Same nodes, point for point and control for control, to six decimals. */
function expectNodesClose(actual: readonly BioshapePathNode[], expected: readonly BioshapePathNode[]) {
  expect(actual).toHaveLength(expected.length);
  const close = (a: { x: number; y: number } | undefined, b: { x: number; y: number } | undefined) => {
    expect(a === undefined).toBe(b === undefined);
    if (a && b) { expect(a.x).toBeCloseTo(b.x, 6); expect(a.y).toBeCloseTo(b.y, 6); }
  };
  actual.forEach((node, index) => {
    close(node.point, expected[index].point);
    close(node.inControl, expected[index].inControl);
    close(node.outControl, expected[index].outControl);
  });
}

describe("a drawn bioshape moved through chem-core's patches", () => {
  it.each([
    ["moveObject", "CDXML"], ["moveObject", "CDX"], ["frame-only updateObject", "CDXML"], ["frame-only updateObject", "CDX"]
  ] as const)("draws and exports at the same new place after %s (%s), with no outline warning", (op, format) => {
    const imported = requireDocument(openChemDraftPayload(drawnFixture));
    const before = drawnBySourceId(imported, "61");
    const dx = cdxmlToCssPx(10), dy = cdxmlToCssPx(-5);
    const document = applyPatch(imported, op === "moveObject"
      ? { op: "moveObject", objectId: before.id, x: before.x + dx, y: before.y + dy }
      : { op: "updateObject", objectId: before.id, changes: { x: before.x + dx, y: before.y + dy } });
    const antibody = drawnBySourceId(document, "61");
    // The drawing moved with the frame: the nodes are the imported outline carried by the same offset.
    expectNodesClose(antibody.data.pathNodes!, translateBioshapeNodes(before.data.pathNodes!, { x: dx, y: dy }));
    const drawn = pathNumbers(planNativeArtVisual(antibody, { coordinateSpace: "page" }).pathD!);
    const was = pathNumbers(planNativeArtVisual(before, { coordinateSpace: "page" }).pathD!);
    drawn.forEach((value, index) => expect(value).toBeCloseTo(was[index] + (index % 2 === 0 ? dx : dy), 2));
    // Export writes it where it is drawn, with no warning of an outline edit.
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    expect(writtenFile(output).bioshapes[0]).toMatchObject({ BioShapeType: "Immunoglobin", BoundingBox: "50 35 110 115" });
    const reopened = drawnBySourceId(requireDocument(reopen(output)), writtenFile(output).bioshapes[0].id);
    expectFrameClose(frameOf(reopened), frameOf(antibody));
    expectNodesClose(reopened.data.pathNodes!, antibody.data.pathNodes!);
  });
});

describe("two-component axis points", () => {
  // The axes give the same 40 x 40 point square as the box; the box's left edge is off the page, so export fits the page.
  const twoComponent = `<CDXML><page id="1" BoundingBox="0 0 612 792">
    <bioshape id="95" BioShapeType="Receptor" BoundingBox="-10 80 30 120" Center3D="10 100" MajorAxisEnd3D="30 100" MinorAxisEnd3D="10 120"/>
  </page></CDXML>`;

  it.each(["CDXML", "CDX"] as const)("move with the page fit and back in %s without ChemDraft data", format => {
    const document = requireDocument(openChemDraftPayload(twoComponent));
    const original = drawnBySourceId(document, "95");
    expectFrameClose(frameOf(original), frame(-10, 80, 30, 120));
    const output = exporters[format](document, false);
    const [written] = writtenFile(output).bioshapes;
    // In the written file the axes moved with the box: the page fit shifted them all alike.
    const box = written.BoundingBox.split(" ").map(Number);
    const center = written.Center3D.split(" ").map(Number);
    expect(box[0]).not.toBe(-10);
    expect(center[0] - box[0]).toBeCloseTo(20, 6);
    expect(center[1] - box[1]).toBeCloseTo(20, 6);
    expect(written.MajorAxisEnd3D.split(" ").map(Number)[0] - box[0]).toBeCloseTo(40, 6);
    expect(written.MinorAxisEnd3D.split(" ").map(Number)[1] - box[1]).toBeCloseTo(40, 6);
    // Reopened, the origin is restored: the shape is drawn where it was, its points as the file had them (CDX adds z = 0).
    const reopened = drawnBySourceId(requireDocument(reopen(output)), written.id);
    expectFrameClose(frameOf(reopened), frameOf(original));
    expectNodesClose(reopened.data.pathNodes!, original.data.pathNodes!);
    const attributes = rawAttributes(reopened);
    const z = format === "CDX" ? " 0" : "";
    expect(attributes).toMatchObject({ BoundingBox: "-10 80 30 120", Center3D: `10 100${z}`, MajorAxisEnd3D: `30 100${z}`, MinorAxisEnd3D: `10 120${z}` });
  });
});

describe("bioshape fill and outline paints", () => {
  const colortable = `<colortable><color r="1" g="1" b="1"/><color r="0" g="0" b="0"/><color r="0.8" g="0.2" b="0.2"/><color r="0.2" g="0.4" b="0.8"/></colortable>`;
  const painted = `<CDXML>${colortable}<page id="1" BoundingBox="0 0 612 792">
    <bioshape id="1" BioShapeType="Cloud" BoundingBox="100 100 200 160" color="4" bgcolor="5"/>
    <bioshape id="2" BioShapeType="Receptor" BoundingBox="250 100 300 180" color="4" bgcolor="5" FillType="None"/>
  </page></CDXML>`;

  it("imports FillType None with no fill, and writes it back unchanged", () => {
    const document = requireDocument(openChemDraftPayload(painted));
    expect(drawnBySourceId(document, "1").style).toMatchObject({ strokeColor: "#cc3333", fillColor: "#3366cc" });
    expect(drawnBySourceId(document, "2").style).toMatchObject({ strokeColor: "#cc3333", fillColor: "none" });
    expect(planNativeArtVisual(drawnBySourceId(document, "2"), { coordinateSpace: "page" }).fill.paint.kind).toBe("none");
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([]);
    expect(writtenFile(output).bioshapes.map(withoutId)).toEqual(bioshapeObjects(document).map(object => withoutId(rawAttributes(object))));
  });

  it.each(["CDXML", "CDX"] as const)("writes No Fill as FillType None, and a fill on an unfilled shape as Solid, in %s", format => {
    const document = requireDocument(openChemDraftPayload(painted));
    const cloud = drawnBySourceId(document, "1"), receptor = drawnBySourceId(document, "2");
    // As the app's No Fill sets it (applyGraphicObjectNoneToSelection).
    cloud.style = { ...cloud.style, fillColor: "none", fillMode: undefined, fillPaint: { kind: "none" } };
    receptor.style = { ...receptor.style, fillColor: "#3366cc", fillPaint: { kind: "solid", color: "#3366cc" } };
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    const file = writtenFile(output);
    expect(file.bioshapes[0].FillType).toBe("None");
    expect(file.colorAt(file.bioshapes[0].bgcolor)).toBe("#3366cc");
    expect(file.bioshapes[1].FillType).toBe("Solid");
    expect(file.colorAt(file.bioshapes[1].bgcolor)).toBe("#3366cc");
    const reopened = bioshapeObjects(requireDocument(reopen(output))) as GraphicObject[];
    expect(reopened[0].style.fillColor).toBe("none");
    expect(reopened[1].style.fillColor).toBe("#3366cc");
  });

  it("writes the fill the renderer draws: an explicit paint over the fill color", () => {
    const document = requireDocument(openChemDraftPayload(painted));
    const cloud = drawnBySourceId(document, "1");
    cloud.style = { ...cloud.style, fillPaint: { kind: "solid", color: "#22aa44" }, strokePaint: { kind: "solid", color: "#aa2222" } };
    expect(planNativeArtVisual(cloud, { coordinateSpace: "page" }).fill.paint).toMatchObject({ kind: "solid", color: "#22aa44" });
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([]);
    const file = writtenFile(output);
    expect(file.colorAt(file.bioshapes[0].bgcolor)).toBe("#22aa44");
    expect(file.colorAt(file.bioshapes[0].color)).toBe("#aa2222");
    expect(file.bioshapes[0].FillType).toBeUndefined();
  });

  it("keeps the original outline, or fill, that a bioshape cannot store, and says so", () => {
    const document = requireDocument(openChemDraftPayload(painted));
    const cloud = drawnBySourceId(document, "1"), receptor = drawnBySourceId(document, "2");
    // As the app's no-stroke sets it.
    cloud.style = { ...cloud.style, strokeColor: "none", strokePaint: { kind: "none" } };
    receptor.style = { ...receptor.style, fillPaint: { kind: "linear-gradient", stops: [{ offset: 0, color: "#ffffff" }, { offset: 1, color: "#000000" }], x1: 0, y1: 0, x2: 1, y2: 1, units: "object" } };
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([
      { code: "cdxml.bioshape_paint_not_written", sourceObjectId: cloud.id,
        message: "CDXML export: bioshape 1 has no outline in ChemDraft, which a bioshape cannot store; it is written with its original outline." },
      { code: "cdxml.bioshape_paint_not_written", sourceObjectId: receptor.id,
        message: "CDXML export: bioshape 2 has a fill other than a plain color in ChemDraft, which a bioshape cannot store; it is written with its original fill." }
    ]);
    const file = writtenFile(output);
    expect(file.colorAt(file.bioshapes[0].color)).toBe("#cc3333");
    expect(file.bioshapes[1]).toMatchObject({ FillType: "None", bgcolor: "5" });
  });
});

describe("bioshape tilt and line width", () => {
  it.each(["CDXML", "CDX"] as const)("writes a changed line width as LineWidth in %s", format => {
    const document = requireDocument(openChemDraftPayload(drawnFixture));
    const antibody = drawnBySourceId(document, "61");
    antibody.style = { ...antibody.style, strokeWidth: cdxmlToCssPx(3.5) };
    const receptor = drawnBySourceId(document, "62");
    // A shape with no LineWidth was drawn at one point: that width is no change.
    expect(receptor.style.strokeWidth).toBe(cdxmlToCssPx(1));
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    const file = writtenFile(output);
    expect(file.bioshapes[0].LineWidth).toBe("3.5");
    expect(file.bioshapes[1].LineWidth).toBeUndefined();
    const reopened = bioshapeObjects(requireDocument(reopen(output))) as GraphicObject[];
    expect(reopened[0].style.strokeWidth).toBeCloseTo(cdxmlToCssPx(3.5), 6);
  });

  it("warns that an X/Y tilt is not written", () => {
    const document = requireDocument(openChemDraftPayload(drawnFixture));
    const antibody = drawnBySourceId(document, "61");
    antibody.style = { ...antibody.style, tiltXDegrees: 20, tiltYDegrees: 0 };
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(output.warnings).toEqual([{ code: "cdxml.bioshape_tilt_not_written", sourceObjectId: antibody.id,
      message: "CDXML export: bioshape 61 was tilted in ChemDraft, which a bioshape cannot store; it is written untilted." }]);
    // An untilted shape (tilt 0 both ways) is no change.
    antibody.style = { ...antibody.style, tiltXDegrees: 0, tiltYDegrees: 0 };
    expect(exportDocumentToCdxml(document, { embedNativePayload: false }).warnings).toEqual([]);
  });
});

describe("ion channel, membrane and DNA bioshapes", () => {
  const sourceIds = ["91", "92", "93", "94", "95"];

  it("imports an ion channel in a membrane, membranes and DNA as native closed paths, and a helix protein as a placeholder", () => {
    const result = openChemDraftPayload(membraneFixture);
    const document = requireDocument(result);
    const typeOf = (warning: { message: string }) => warning.message.match(/bioshape (\d+) \(([^)]*)\)/)!.slice(1);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_drawn_approximation").map(typeOf))
      .toEqual([["91", "membrane line"], ["92", "ion channel"], ["93", "membrane line"], ["94", "DNA"], ["95", "DNA"]]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn").map(warning => warning.message)).toEqual([
      "CDXML bioshape 96 (helix protein) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX."
    ]);
    placeholderBySourceId(document, "96");
    for (const id of sourceIds) {
      const graphic = drawnBySourceId(document, id);
      const attributes = rawAttributes(graphic);
      const placement = bioshapePlacement(attributes)!;
      expect(graphic).toMatchObject({ type: "graphic", graphicKind: "path", style: { source: "cdxml-bioshape" }, data: { artPathKind: "bezier", pathClosed: true } });
      expect(frameOf(graphic)).toEqual(placement.frame);
      expect(graphic.rotation).toBe(placement.rotation);
      // The outline is the type's own, with the file's per-type parameters, inside its frame.
      expect(graphic.data.pathNodes).toEqual(bioshapePathNodes(placement, attributes));
      expect(graphic.data.pathNodes!.length).toBeLessThanOrEqual(BIOSHAPE_MAX_OUTLINE_NODES);
      for (const node of graphic.data.pathNodes!) for (const point of [node.point, node.inControl, node.outControl]) {
        if (!point) continue;
        expect(point.x).toBeGreaterThanOrEqual(graphic.x - 1e-9);
        expect(point.x).toBeLessThanOrEqual(graphic.x + graphic.width + 1e-9);
        expect(point.y).toBeGreaterThanOrEqual(graphic.y - 1e-9);
        expect(point.y).toBeLessThanOrEqual(graphic.y + graphic.height + 1e-9);
      }
      // One subpath, as the canvas and SVG draw it.
      const pathD = planNativeArtVisual(graphic, { coordinateSpace: "page" }).pathD ?? "";
      expect(pathD.trim()).toMatch(/^M[^MZ]+Z$/i);
    }
    // The ion channel takes its pore from CylinderDistance; the membrane its spacing from MembraneElementSize.
    const channel = drawnBySourceId(document, "92");
    expect(channel.data.pathNodes).toEqual(translateBioshapeNodes(bioshapeOutline("IonChannel",
      { width: channel.width, height: channel.height, poreWidth: cdxmlToCssPx(6) }), { x: channel.x, y: channel.y }));
    expect(channel.style).toEqual({ source: "cdxml-bioshape", strokeColor: "#cc3333", fillColor: "#3366cc", strokeWidth: cdxmlToCssPx(1.5) });
    const membrane = drawnBySourceId(document, "91");
    expect(membrane.data.pathNodes!.filter(node => Math.abs(node.point.y - membrane.y) < 1e-9)).toHaveLength(300 / 12);
    expect(membrane.style).toMatchObject({ strokeColor: "#000000", fillColor: "#99cc66" });
    // DNA placed by axes pointing up, its minor axis to the left: turned and mirrored, unfilled.
    const upright = drawnBySourceId(document, "95");
    expect(upright.rotation).toBe(-90);
    expectFrameClose(frameOf(upright), frame(330, 280, 570, 320));
    expect(upright.data.pathNodes).toEqual(translateBioshapeNodes(bioshapeOutline("DNA",
      { width: upright.width, height: upright.height, mirrored: true }), { x: upright.x, y: upright.y }));
    expect(upright.style).toMatchObject({ strokeColor: "#3366cc", fillColor: "none" });
    const helix = drawnBySourceId(document, "94");
    expect(helix.data.pathNodes).toEqual(translateBioshapeNodes(bioshapeOutline("DNA",
      { width: helix.width, height: helix.height, waveLength: cdxmlToCssPx(40), waveOffset: cdxmlToCssPx(8) }), { x: helix.x, y: helix.y }));
  });

  it.each([["CDXML", false], ["CDXML", true], ["CDX", false], ["CDX", true]] as const)(
    "writes them back to %s (ChemDraft data embedded: %s) unchanged, and reopens to the same drawing", (format, embedded) => {
      const document = requireDocument(openChemDraftPayload(membraneFixture));
      const before = bioshapeObjects(document);
      const output = exporters[format](document, embedded);
      expect(output.warnings).toEqual([]);
      expect(writtenFile(output).bioshapes.map(withoutId)).toEqual(before.map(object => withoutId(rawAttributes(object))));
      const after = bioshapeObjects(requireDocument(reopen(output)));
      expect(after.map(object => object.type)).toEqual(before.map(object => object.type));
      for (const [index, original] of before.entries()) {
        expectFrameClose(frameOf(after[index]), frameOf(original));
        if (!isDrawn(original)) continue;
        const reopened = after[index] as GraphicObject;
        expect(reopened.style).toEqual(original.style);
        // Every node and every control point, to six decimals.
        expectNodesClose(reopened.data.pathNodes!, original.data.pathNodes!);
      }
    });

  it.each(["CDXML", "CDX"] as const)("writes a moved and recolored ion channel, membrane and DNA back to %s", format => {
    const imported = requireDocument(openChemDraftPayload(membraneFixture));
    const importedChannel = drawnBySourceId(imported, "92"), importedHelix = drawnBySourceId(imported, "94");
    importedChannel.style = { ...importedChannel.style, strokeColor: "#225588", fillColor: "#a22" };
    importedHelix.style = { ...importedHelix.style, fillPaint: { kind: "none" } };
    const document = moveBy(imported, [[drawnBySourceId(imported, "91"), cdxmlToCssPx(10), cdxmlToCssPx(-5)],
      [importedChannel, cdxmlToCssPx(10), cdxmlToCssPx(-5)], [drawnBySourceId(imported, "93"), cdxmlToCssPx(-20), cdxmlToCssPx(4)],
      [drawnBySourceId(imported, "95"), cdxmlToCssPx(6), cdxmlToCssPx(6)]]);
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    const file = writtenFile(output);
    const [membrane, channel, axisMembrane, helix, upright, protein] = file.bioshapes;
    expect(membrane).toMatchObject({ BioShapeType: "MembraneLine", BoundingBox: "50 95 350 125", MembraneElementSize: "12" });
    expect(channel).toMatchObject({ BioShapeType: "IonChannel", BoundingBox: "180 83 220 137", CylinderDistance: "6", LineWidth: "1.5" });
    expect(file.colorAt(channel.color)).toBe("#225588");
    expect(file.colorAt(channel.bgcolor)).toBe("#aa2222");
    expect(axisMembrane).toMatchObject({ Center3D: "180 254 0", MajorAxisEnd3D: "300 254 0", MinorAxisEnd3D: "180 266 0" });
    expect(helix).toMatchObject({ BoundingBox: "40 320 340 360", FillType: "None", DNAWaveLength: "40" });
    expect(upright).toMatchObject({ Center3D: "456 306 0", MajorAxisEnd3D: "456 186 0", MinorAxisEnd3D: "436 306 0", FillType: "None" });
    expect(protein.BoundingBox).toBe("400 400 460 460");
    const reopened = requireDocument(reopen(output));
    for (const id of sourceIds) expect(bioshapeObjects(reopened).find(object => rawAttributes(object).BioShapeType === rawAttributes(drawnBySourceId(document, id)).BioShapeType)?.type).toBe("graphic");
    const after = bioshapeObjects(reopened) as GraphicObject[];
    for (const [index, id] of sourceIds.entries()) {
      const moved = drawnBySourceId(document, id);
      expectFrameClose(frameOf(after[index]), frameOf(moved));
      expect(after[index].rotation).toBeCloseTo(moved.rotation, 9);
    }
    expect(after[1].style).toMatchObject({ strokeColor: "#225588", fillColor: "#aa2222" });
    expect(after[3].style).toMatchObject({ fillColor: "none" });
  });

  it.each([["CDXML", false], ["CDXML", true], ["CDX", false], ["CDX", true]] as const)(
    "warns when an ion channel's, membrane's or DNA's own nodes were edited, as for every drawn type (%s, embedded: %s)", (format, embedded) => {
      const document = requireDocument(openChemDraftPayload(membraneFixture));
      const edited = ["91", "92", "94"].map(id => drawnBySourceId(document, id));
      for (const graphic of edited) {
        const nodes = graphic.data.pathNodes!.map(node => ({ ...node }));
        nodes[3] = { ...nodes[3], point: { x: nodes[3].point.x, y: nodes[3].point.y + 4 } };
        graphic.data = { ...graphic.data, pathNodes: nodes };
      }
      const output = exporters[format](document, embedded);
      expect(output.warnings.map(warning => [warning.code, warning.sourceObjectId])).toEqual(edited.map(graphic => ["cdxml.bioshape_outline_not_written", graphic.id]));
      const file = writtenFile(output);
      expect(file.bioshapes[0]).toMatchObject({ BioShapeType: "MembraneLine", BoundingBox: "40 100 340 130" });
      expect(file.bioshapes[1]).toMatchObject({ BioShapeType: "IonChannel", BoundingBox: "170 88 210 142" });
      expect(file.bioshapes[3]).toMatchObject({ BioShapeType: "DNA", BoundingBox: "40 320 340 360" });
      if (embedded) {
        // The embedded ChemDraft data keeps the edited outlines themselves.
        const reopened = requireDocument(reopen(output));
        for (const graphic of edited) expectNodesClose(drawnBySourceId(reopened, graphic.compatibility!.originalId!).data.pathNodes!, graphic.data.pathNodes!);
      }
    });

  it("keeps every type it does not draw a placeholder", () => {
    const undrawnTypes = ["HelixProtein", "Mitochondrion", "RibosomeA", "RibosomeB", "tRNA", "Golgi", "EndoplasmicReticulum", "MembraneArc", "MembraneEllipse", "MembraneMicelle", "Cylinder"];
    const result = openChemDraftPayload(`<CDXML><page id="1" BoundingBox="0 0 612 792">${undrawnTypes
      .map((type, index) => `<bioshape id="${index + 1}" BioShapeType="${type}" BoundingBox="${10 + index * 40} 10 ${40 + index * 40} 60"/>`).join("")}</page></CDXML>`);
    const document = requireDocument(result);
    expect(bioshapeObjects(document).map(object => object.type)).toEqual(undrawnTypes.map(() => "unknown-compatibility-object"));
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_drawn_approximation")).toEqual([]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn")).toHaveLength(undrawnTypes.length);
  });
});

/** A one-page CDXML file holding the given bioshapes. */
function bioshapePage(...bioshapes: string[]): string {
  return `<CDXML><page id="1" BoundingBox="0 0 4000 4000">${bioshapes.join("")}</page></CDXML>`;
}

/** Flip the graphic's nodes across its own centre, keeping its frame, as the app's flip command does. */
function flipInPlace(graphic: GraphicObject, axis: "horizontal" | "vertical") {
  const cx = graphic.x + graphic.width / 2, cy = graphic.y + graphic.height / 2;
  const flip = (point?: { x: number; y: number }) => point && (axis === "horizontal" ? { x: 2 * cx - point.x, y: point.y } : { x: point.x, y: 2 * cy - point.y });
  graphic.data = { ...graphic.data, pathNodes: graphic.data.pathNodes!.map(node => ({ point: flip(node.point)!,
    ...(node.inControl ? { inControl: flip(node.inControl) } : {}), ...(node.outControl ? { outControl: flip(node.outControl) } : {}) })) };
}

const outlineCodes = (output: { warnings: readonly { code: string }[] }) =>
  output.warnings.filter(warning => warning.code === "cdxml.bioshape_outline_not_written").length;

describe("telling an edited outline from a moved one, on long thin shapes", () => {
  // 3000 x 3 points: a flip across the thin side moves no node more than the old tolerance (a thousandth of the long side) allowed.
  const longThin = bioshapePage(
    `<bioshape id="1" BioShapeType="DNA" BoundingBox="100 100 3100 103"/>`,
    `<bioshape id="2" BioShapeType="MembraneLine" BoundingBox="100 200 3100 203"/>`,
    `<bioshape id="3" BioShapeType="DNA" BoundingBox="300 300 303 3300"/>`,
    `<bioshape id="4" BioShapeType="MembraneLine" BoundingBox="400 300 403 3300"/>`
  );

  it.each([["CDXML", false], ["CDXML", true], ["CDX", false], ["CDX", true]] as const)(
    "warns when a long thin DNA or membrane is flipped across its thin side (%s, embedded: %s)", (format, embedded) => {
      const document = requireDocument(openChemDraftPayload(longThin));
      expect(exporters[format](document, embedded).warnings).toEqual([]);
      flipInPlace(drawnBySourceId(document, "1"), "vertical");
      flipInPlace(drawnBySourceId(document, "2"), "vertical");
      flipInPlace(drawnBySourceId(document, "3"), "horizontal");
      flipInPlace(drawnBySourceId(document, "4"), "horizontal");
      const output = exporters[format](document, embedded);
      expect(output.warnings.map(warning => [warning.code, warning.sourceObjectId])).toEqual(["1", "2", "3", "4"]
        .map(id => ["cdxml.bioshape_outline_not_written", drawnBySourceId(document, id).id]));
      // Written as the file had it: same box, same type.
      expect(writtenFile(output).bioshapes.map(withoutId)).toEqual(bioshapeObjects(document).map(object => withoutId(rawAttributes(object))));
    });

  it.each(["IonChannel", "MembraneLine", "DNA"] as const)("warns when a control point of a 1000 x 20 px %s is dragged 0.75 px", type => {
    // 750 x 15 points is 1000 x 20 px.
    const document = requireDocument(openChemDraftPayload(bioshapePage(`<bioshape id="1" BioShapeType="${type}" BoundingBox="100 100 850 115"/>`)));
    const graphic = drawnBySourceId(document, "1");
    expect(frameOf(graphic)).toMatchObject({ width: 1000, height: 20 });
    expect(outlineCodes(exportDocumentToCdxml(document, { embedNativePayload: false }))).toBe(0);
    const index = graphic.data.pathNodes!.findIndex(node => node.outControl);
    expect(index).toBeGreaterThanOrEqual(0);
    graphic.data = { ...graphic.data, pathNodes: graphic.data.pathNodes!.map((node, at) => at === index
      ? { ...node, outControl: { x: node.outControl!.x + 0.75, y: node.outControl!.y } } : node) };
    expect(outlineCodes(exportDocumentToCdxml(document, { embedNativePayload: false }))).toBe(1);
    expect(outlineCodes(exportDocumentToCdx(document, { embedNativePayload: true }))).toBe(1);
  });

  it.each(["CDXML", "CDX"] as const)("does not warn after ordinary moves, however many and however far, nor after a whole-shape resize (%s)", format => {
    let document = requireDocument(openChemDraftPayload(longThin));
    // Many uneven moves, far across the page and back most of the way.
    for (const [dx, dy] of [[0.37, -0.11], [1234.5678, 987.654], [-0.003, 0.001], [-1200.25, -950.5], [3.3, 7.77]]) {
      document = moveBy(document, bioshapeObjects(document).map(object => [object, dx, dy] as const));
    }
    expect(exporters[format](document, false).warnings).toEqual([]);
    expect(exporters[format](document, true).warnings).toEqual([]);
    // A resize carries every node with the frame: only the size is reported, not the outline.
    document = structuredClone(document);
    const resized = drawnBySourceId(document, "1");
    resizeTo(resized, { x: resized.x - 7.5, y: resized.y + 1, width: resized.width * 0.9, height: resized.height * 3 });
    expect(exporters[format](document, false).warnings.map(warning => warning.code)).toEqual(["cdxml.bioshape_transform_not_written"]);
  });
});

describe("DNA drawn with adjusted parameters", () => {
  it("draws DNA whose offset is half a turn, or whose turn is far longer than the helix, with a note, and writes the file's values back", () => {
    const result = openChemDraftPayload(bioshapePage(
      `<bioshape id="1" BioShapeType="DNA" BoundingBox="40 320 340 360" DNAWaveLength="40" DNAWaveOffset="20"/>`,
      `<bioshape id="2" BioShapeType="DNA" BoundingBox="40 420 340 460" DNAWaveLength="5000"/>`,
      `<bioshape id="3" BioShapeType="DNA" BoundingBox="40 520 340 560" DNAWaveLength="40" DNAWaveOffset="8"/>`
    ));
    const document = requireDocument(result);
    const notes = result.warnings.filter(warning => warning.code === "cdxml.bioshape_parameters_adjusted");
    expect(notes.map(warning => [warning.sourceObjectId, warning.message])).toEqual([
      [drawnBySourceId(document, "1").id, "CDXML bioshape 1 (DNA) is drawn with adjusted parameters: its DNAWaveOffset (20, 0.5 of a turn) would lay both strands on each other, so the second strand is drawn 0.3 of a turn along instead. The file's own values are saved back unchanged when you export CDXML or CDX."],
      [drawnBySourceId(document, "2").id, "CDXML bioshape 2 (DNA) is drawn with adjusted parameters: its DNAWaveLength (5000) is longer than the helix, so it is drawn with one turn along its length. The file's own values are saved back unchanged when you export CDXML or CDX."]
    ]);
    // The note travels with the object, as the approximation note does.
    expect(drawnBySourceId(document, "1").compatibility!.warnings!.map(warning => warning.code))
      .toEqual(["cdxml.bioshape_drawn_approximation", "cdxml.bioshape_parameters_adjusted"]);
    // The half-turn offset is drawn as 0.3 of a turn, the long turn as one turn along the helix.
    const halfTurn = drawnBySourceId(document, "1"), longTurn = drawnBySourceId(document, "2");
    expectNodesClose(halfTurn.data.pathNodes!, translateBioshapeNodes(bioshapeOutline("DNA",
      { width: halfTurn.width, height: halfTurn.height, waveLength: cdxmlToCssPx(40), waveOffset: cdxmlToCssPx(12) }), { x: halfTurn.x, y: halfTurn.y }));
    expectNodesClose(longTurn.data.pathNodes!, translateBioshapeNodes(bioshapeOutline("DNA",
      { width: longTurn.width, height: longTurn.height, waveLength: longTurn.width }), { x: longTurn.x, y: longTurn.y }));
    for (const format of ["CDXML", "CDX"] as const) {
      const output = exporters[format](document, false);
      expect(output.warnings).toEqual([]);
      expect(writtenFile(output).bioshapes.map(attributes => [attributes.DNAWaveLength, attributes.DNAWaveOffset]))
        .toEqual([["40", "20"], ["5000", undefined], ["40", "8"]]);
    }
  });
});

describe("near-square membranes and DNA", () => {
  it.each([["MembraneLine", "CDX"], ["MembraneLine", "CDXML"], ["DNA", "CDX"], ["DNA", "CDXML"]] as const)(
    "keep their direction when moved and written to %s (%s)", (type, format) => {
      // 40 x 40 points, though 290.1 - 250.1 is 40.00000000000003 and, moved 10 points down, 300.1 - 260.1 is exactly 40.
      const imported = requireDocument(openChemDraftPayload(bioshapePage(`<bioshape id="1" BioShapeType="${type}" BoundingBox="100 250.1 140 290.1"/>`)));
      const document = moveBy(imported, [[drawnBySourceId(imported, "1"), 0, cdxmlToCssPx(10)]]);
      const moved = drawnBySourceId(document, "1");
      const output = exporters[format](document, false);
      expect(output.warnings).toEqual([]);
      // CDX stores 1/65536 of a point: 260.1 comes back as 260.1000061.
      writtenFile(output).bioshapes[0].BoundingBox.split(" ").map(Number)
        .forEach((value, index) => expect(value).toBeCloseTo([100, 260.1, 140, 300.1][index], 4));
      const reopened = bioshapeObjects(requireDocument(reopen(output)))[0] as GraphicObject;
      for (const key of ["x", "y", "width", "height"] as const) expect(reopened[key]).toBeCloseTo(moved[key], 3);
      // The same outline where it was moved to, not one turned by 90 degrees.
      expect(reopened.data.pathNodes).toHaveLength(moved.data.pathNodes!.length);
      reopened.data.pathNodes!.forEach((node, index) => {
        expect(node.point.x).toBeCloseTo(moved.data.pathNodes![index].point.x, 3);
        expect(node.point.y).toBeCloseTo(moved.data.pathNodes![index].point.y, 3);
      });
    });
});

describe("malformed children of a kept bioshape", () => {
  const source = bioshapePage(
    `<bioshape id="1" BioShapeType="Receptor" BoundingBox="100 100 150 180"><objecttag id="2" Name="label" TagType="String" Value="A"/></bioshape>`,
    `<bioshape id="3" BioShapeType="Golgi" BoundingBox="200 100 260 160"><objecttag id="4" Name="label" TagType="String" Value="B"/></bioshape>`
  );

  /** The document saved, damaged (a null, a number and an array among the kept children, and a null inside an object tag) and reopened. */
  function damagedDocument(): ChemDraftDocument {
    const saved = JSON.parse(serializeDocument(requireDocument(openChemDraftPayload(source))));
    for (const object of saved.pages[0].objects) {
      const element = object.type === "graphic" ? object.compatibility.unknown.cdxmlBioshape : object.raw;
      const tag = element.children.find((node: Record<string, unknown>) => node && "objecttag" in node);
      tag.objecttag = [null, ...(Array.isArray(tag.objecttag) ? tag.objecttag : [])];
      element.children = [null, tag, 7, ["objecttag"]];
    }
    return parseDocument(saved);
  }

  it.each([["CDXML", false], ["CDXML", true], ["CDX", false], ["CDX", true]] as const)(
    "skips them with a warning and writes the rest (%s, embedded: %s)", (format, embedded) => {
      const document = damagedDocument();
      const output = exporters[format](document, embedded);
      expect(output.warnings).toEqual(["1", "3"].map(id => ({ code: "cdxml.bioshape_children_malformed", sourceObjectId: bySourceId(document, id).id,
        message: `${format} export: bioshape ${id} keeps 4 malformed child nodes (not an XML element, text or comment) from its source; they are skipped, and the rest of the bioshape is written.` })));
      const file = writtenFile(output);
      expect(file.bioshapes.map(attributes => attributes.BioShapeType)).toEqual(["Receptor", "Golgi"]);
      if (format === "CDXML") {
        const tags = xmlElements(xmlElements(parseCdxml((output as { contents: string }).contents), "bioshape").flatMap(element => element.children), "objecttag");
        expect(tags.map(tag => tag.attributes.Value)).toEqual(["A", "B"]);
      }
    });
});

describe("the drawing limit for documents with very many bioshapes", () => {
  /** A membrane long enough, with lipids small enough, to draw the most lipids a membrane draws. */
  const membraneAttributes = (id: number): Record<string, string> => {
    const x = 10 + (id % 5) * 700, y = 10 + (Math.floor(id / 5) * 25) % 3900;
    return { id: String(id), BioShapeType: "MembraneLine", BoundingBox: `${x} ${y} ${x + 600} ${y + 20}`, MembraneElementSize: "2" };
  };
  const membrane = (id: number) => `<bioshape ${Object.entries(membraneAttributes(id)).map(([name, value]) => `${name}="${value}"`).join(" ")}/>`;
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
  const nodesPerMembrane = (() => {
    const attributes = membraneAttributes(1);
    return bioshapePathNodes(bioshapePlacement(attributes)!, attributes).length;
  })();
  /** How many such membranes fit: each is admitted while the largest outline still fits the budget. */
  const drawnUnderBudget = Math.floor((BIOSHAPE_OUTLINE_NODE_BUDGET - BIOSHAPE_MAX_OUTLINE_NODES) / nodesPerMembrane) + 1;

  /**
   * `count` membranes over two pages: the first 40% at the top of page 1, the next 40% in a group on
   * page 2, the rest in a molecule fragment on page 2.
   */
  function manyMembranes(count: number): string {
    const first = Math.floor(count * 0.4), second = Math.floor(count * 0.8);
    return `<CDXML><page id="900001" BoundingBox="0 0 4000 4000">${range(1, first).map(membrane).join("")}</page>`
      + `<page id="900002" BoundingBox="0 0 4000 4000"><group id="900003">${range(first + 1, second).map(membrane).join("")}</group>`
      + `<fragment id="900004"><n id="900005" p="3000 3950"/><n id="900006" p="3014 3958"/><b id="900007" B="900005" E="900006"/>${range(second + 1, count).map(membrane).join("")}</fragment>`
      + `</page></CDXML>`;
  }

  function allBioshapes(document: ChemDraftDocument): BioshapeObject[] {
    return document.pages.flatMap(page => page.objects.filter((object): object is BioshapeObject =>
      (object.type === "unknown-compatibility-object" && object.sourceObjectType === "bioshape")
      || (object.type === "graphic" && object.compatibility?.unknown.cdxmlBioshape !== undefined)));
  }

  /** Open `source`, counting every outline node built while opening it. */
  function openCounting(open: () => ChemDraftOpenResult): { result: ChemDraftOpenResult; built: number; outlines: number } {
    const outline = vi.mocked(bioshapeOutline);
    outline.mockClear();
    const result = open();
    const built = outline.mock.results.reduce((sum, entry) => sum + (entry.value as BioshapePathNode[]).length, 0);
    const outlines = outline.mock.calls.length;
    outline.mockClear();
    return { result, built, outlines };
  }

  const limitWarnings = (result: ChemDraftOpenResult) => result.warnings.filter(warning => warning.code === "cdxml.bioshape_drawing_limit");

  it("is far above a real figure, and a membrane at its most lipids is the largest outline", () => {
    expect(nodesPerMembrane).toBeGreaterThan(500);
    expect(nodesPerMembrane).toBeLessThanOrEqual(BIOSHAPE_MAX_OUTLINE_NODES);
    expect(Math.floor(BIOSHAPE_OUTLINE_NODE_BUDGET / BIOSHAPE_MAX_OUTLINE_NODES)).toBeGreaterThanOrEqual(384);
    expect(drawnUnderBudget).toBeGreaterThan(380);
  });

  it("draws up to the limit across pages, groups and fragments, keeps the rest as placeholders and warns once", () => {
    const count = drawnUnderBudget + 60;
    const { result, built, outlines } = openCounting(() => openChemDraftPayload(manyMembranes(count)));
    const document = requireDocument(result);
    const shapes = allBioshapes(document);
    expect(shapes).toHaveLength(count);
    const drawn = shapes.filter(isDrawn), placeholders = shapes.filter(shape => !isDrawn(shape)) as UnknownCompatibilityObject[];
    expect(drawn).toHaveLength(drawnUnderBudget);
    expect(placeholders).toHaveLength(60);
    // Only the drawn shapes' outlines were built, and they fit the budget.
    expect(outlines).toBe(drawnUnderBudget);
    expect(built).toBe(drawnUnderBudget * nodesPerMembrane);
    expect(built).toBeLessThanOrEqual(BIOSHAPE_OUTLINE_NODE_BUDGET);
    expect(drawn.reduce((sum, shape) => sum + shape.data.pathNodes!.length, 0)).toBe(built);
    // The first shapes the import reaches are drawn: the page-1 ones and the start of the page-2 group.
    expect(drawn.map(shape => shape.compatibility!.originalId)).toEqual(range(1, drawnUnderBudget).map(String));
    expect(placeholders.map(shape => shape.compatibility!.originalId)).toEqual(range(drawnUnderBudget + 1, count).map(String));
    // Placeholders keep their attributes, at the frame their box gives, as an undrawn type does.
    for (const shape of placeholders) {
      expect(shape.raw).toMatchObject({ name: "bioshape", attributes: membraneAttributes(Number(shape.compatibility!.originalId)) });
      expect(frameOf(shape)).toEqual(bioshapeFrame(membraneAttributes(Number(shape.compatibility!.originalId))));
      expect(shape.compatibility!.unknown.cdxmlBioshapeFrame).toEqual(frameOf(shape));
      expect(shape.warning).toBe(`CDXML bioshape ${shape.compatibility!.originalId} (membrane line) is shown as a placeholder box; the file has too many biological shapes for ChemDraft to draw them all; it is saved back when you export CDXML or CDX.`);
    }
    // One warning for all of them, and none of their own.
    expect(limitWarnings(result)).toEqual([{ code: "cdxml.bioshape_drawing_limit",
      message: "This CDXML file has too many biological shapes to draw: 60 bioshapes are shown as placeholder boxes. They are saved back unchanged when you export CDXML or CDX." }]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn")).toEqual([]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_drawn_approximation")).toHaveLength(drawnUnderBudget);
  });

  it.each(["CDXML", "CDX"] as const)("writes every bioshape back to %s unchanged, and the reopened file is limited the same way", format => {
    const count = drawnUnderBudget + 60;
    const document = requireDocument(openChemDraftPayload(manyMembranes(count)));
    const output = exporters[format](document, false);
    expect(output.warnings.filter(warning => warning.code.startsWith("cdxml.bioshape"))).toEqual([]);
    const written = writtenFile(output).bioshapes.map(withoutId);
    const expected = range(1, count).map(id => withoutId(membraneAttributes(id)));
    expect(written).toHaveLength(count);
    expect(written).toEqual(expect.arrayContaining(expected));
    const reopened = openCounting(() => reopen(output));
    const after = allBioshapes(requireDocument(reopened.result));
    expect(after).toHaveLength(count);
    expect(after.filter(isDrawn)).toHaveLength(drawnUnderBudget);
    expect(reopened.built).toBeLessThanOrEqual(BIOSHAPE_OUTLINE_NODE_BUDGET);
    expect(limitWarnings(reopened.result).map(warning => warning.message)).toEqual([
      `This ${format} file has too many biological shapes to draw: 60 bioshapes are shown as placeholder boxes. They are saved back unchanged when you export CDXML or CDX.`]);
  });

  it("builds no more outline nodes than the budget, however many bioshapes the file has", () => {
    const { result, built, outlines } = openCounting(() => openChemDraftPayload(manyMembranes(5000)));
    const shapes = allBioshapes(requireDocument(result));
    expect(shapes).toHaveLength(5000);
    expect(outlines).toBe(drawnUnderBudget);
    expect(built).toBeLessThanOrEqual(BIOSHAPE_OUTLINE_NODE_BUDGET);
    expect(limitWarnings(result)).toHaveLength(1);
    expect(limitWarnings(result)[0].message).toContain(`${5000 - drawnUnderBudget} bioshapes are shown as placeholder boxes`);
    expect(result.warnings.filter(warning => warning.code.startsWith("cdxml.bioshape_") && warning.code !== "cdxml.bioshape_drawn_approximation")).toHaveLength(1);
  });

  it("leaves a document under the limit as it was: every drawable shape drawn, no limit warning", () => {
    for (const fixture of [common, undrawn, oriented, drawnFixture, membraneFixture]) {
      const { result, built } = openCounting(() => openChemDraftPayload(fixture));
      expect(limitWarnings(result)).toEqual([]);
      const shapes = allBioshapes(requireDocument(result));
      for (const shape of shapes) {
        const attributes = rawAttributes(shape);
        expect(isDrawn(shape), `bioshape ${attributes.id}`).toBe(bioshapePlacement(attributes) !== undefined);
      }
      expect(built).toBe(shapes.filter(isDrawn).reduce((sum, shape) => sum + (shape as GraphicObject).data.pathNodes!.length, 0));
    }
    // A document just at the limit draws every shape and warns nothing.
    const atLimit = openCounting(() => openChemDraftPayload(manyMembranes(drawnUnderBudget)));
    expect(allBioshapes(requireDocument(atLimit.result)).every(isDrawn)).toBe(true);
    expect(limitWarnings(atLimit.result)).toEqual([]);
  });
});
