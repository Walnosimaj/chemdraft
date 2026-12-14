import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, DocumentObject, UnknownCompatibilityObject } from "@chemdraft/chem-core";
import { cdxmlFixtures } from "@chemdraft/fixtures";
import { cdxmlToCssPx } from "./coordinates";
import { readCdx, type CdxElement } from "./cdxBinary";
import { elementView, parseCdxml, type OrderedXmlTree, type XmlElementView } from "./cdxmlXml";
import { BIOSHAPE_PARAMETER_ATTRIBUTES, BIOSHAPE_TYPES, bioshapeFrame, readBioshape, shiftBioshapeAttributes } from "./bioshapes";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload, type ChemDraftOpenResult } from "./index";

const common = cdxmlFixtures["bioshapes-common.cdxml"];
const undrawn = cdxmlFixtures["bioshapes-undrawn.cdxml"];
const oriented = cdxmlFixtures["bioshape-oriented.cdxml"];

function requireDocument(result: ChemDraftOpenResult): ChemDraftDocument {
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

function bioshapeObjects(document: ChemDraftDocument): UnknownCompatibilityObject[] {
  return document.pages[0].objects.filter((object): object is UnknownCompatibilityObject =>
    object.type === "unknown-compatibility-object" && object.sourceObjectType === "bioshape");
}

function bySourceId(document: ChemDraftDocument, id: string): UnknownCompatibilityObject {
  const found = bioshapeObjects(document).find(object => object.compatibility?.originalId === id);
  expect(found, `bioshape ${id}`).toBeDefined();
  return found!;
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

function rawAttributes(object: UnknownCompatibilityObject): Record<string, string> {
  return (object.raw as XmlElementView).attributes;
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
    const placeholders = result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn");
    expect(placeholders.map(warning => warning.message.match(/bioshape (\d+) \(([^)]*)\)/)!.slice(1))).toEqual([
      ["11", "immunoglobulin"], ["12", "receptor"], ["13", "two-substrate enzyme"], ["14", "ion channel"], ["15", "DNA"],
      ["16", "G protein alpha subunit"], ["17", "membrane line"], ["18", "helix protein"]
    ]);
    const document = requireDocument(result);
    for (const warning of placeholders) expect(bioshapeObjects(document).map(object => object.id)).toContain(warning.sourceObjectId);
    expect(placeholders[0].message).toBe("CDXML bioshape 11 (immunoglobulin) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX.");
  });

  it("says when a type is not drawn yet, and when the type is not one the format defines", () => {
    const result = openChemDraftPayload(undrawn);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn").map(warning => warning.message)).toEqual([
      "CDXML bioshape 21 (Golgi) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX.",
      "CDXML bioshape 22 (ribosome A) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX.",
      "CDXML bioshape 23 (unknown bioshape type \"Cylinder\") is shown as a placeholder box; ChemDraft does not recognize this bioshape type; it is saved back when you export CDXML or CDX."
    ]);
    const document = requireDocument(result);
    expect(bySourceId(document, "23").warning).toContain("unknown bioshape type \"Cylinder\"");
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
    for (const object of bioshapeObjects(document)) { object.x += cdxmlToCssPx(10); object.y += cdxmlToCssPx(-4); }
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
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
    const antibody = bySourceId(document, "11");
    const membrane = bySourceId(document, "17");
    for (const object of [antibody, membrane]) { object.x += cdxmlToCssPx(22.5); object.y += cdxmlToCssPx(-9); }
    const output = exporters[format](document, false);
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
    const children = (bioshapeObjects(reopened)[0].raw as XmlElementView).children.flatMap(node => {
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
    bioshapeObjects(document)[0].x += cdxmlToCssPx(5);
    const output = exportDocumentToCdxml(document, { embedNativePayload: false });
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

  it("imports each as a placeholder with its type named", () => {
    const result = importCdx(bytes);
    expect(result.warnings.filter(warning => warning.code === "cdxml.object_import_unsupported")).toEqual([]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn").map(warning => warning.message)).toEqual([
      "CDX bioshape 11 (immunoglobulin) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX.",
      "CDX bioshape 12 (unknown bioshape type \"99\") is shown as a placeholder box; ChemDraft does not recognize this bioshape type; it is saved back when you export CDXML or CDX."
    ]);
    const document = requireDocument(result);
    expect(frameOf(bySourceId(document, "11"))).toEqual(frame(100, 40, 180, 100));
    expect(rawAttributes(bySourceId(document, "11"))).toMatchObject({ BioShapeType: "Immunoglobin", EnzymeReceptorSize: "12", NeckWidth: "5.5" });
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
    for (const object of bioshapeObjects(document)) {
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
    for (const object of bioshapeObjects(document)) object.x += 7;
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
    const shape = bySourceId(document, "54");
    expect(frameOf(shape)).toEqual(frame(200, 100, 250, 190));
    expect(result.warnings.filter(warning => warning.code === "cdxml.bioshape_not_drawn")).toEqual([{ code: "cdxml.bioshape_not_drawn", sourceObjectId: shape.id,
      message: "CDXML bioshape 54 (receptor) is shown as a placeholder box; ChemDraft does not draw this bioshape type yet; it is saved back when you export CDXML or CDX." }]);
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
    const channel = bySourceId(document, "14");
    receptor.style = { ...receptor.style, strokeColor: "#A22", fillColor: "3c9" };
    channel.style = { ...channel.style, color: " #258 " };
    const output = exporters[format](document, false);
    expect(output.warnings).toEqual([]);
    const file = writtenFile(output);
    expect(file.colorAt(file.bioshapes[1].color)).toBe("#aa2222");
    expect(file.colorAt(file.bioshapes[1].bgcolor)).toBe("#33cc99");
    expect(file.colorAt(file.bioshapes[3].color)).toBe("#225588");
    expect(file.colorAt(file.bioshapes[0].color)).toBe("#cc3333");
  });
});
