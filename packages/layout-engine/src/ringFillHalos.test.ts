import { createHash } from "node:crypto";
import { createEmptyDocument } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import { nativeMoleculeRings, planMoleculeAtomLabels, planPageSvgRender } from "./index";
import { elementFragments } from "./testing";
import type { PageSvgElementFragment } from "./index";
import { ringHaloDocument, ringHaloStyles } from "./ringFillHalos.fixture";
import { sketchRegressionMolecule } from "./sketchRegression.fixture";

// Bonds end a margin short of each label's ink, so a label draws no knockout by default: on a ring fill
// its glyphs sit straight on the fill. Only a background the user set is drawn, as a plain halo of that
// colour (no composited fill under it).
describe("ring fills and label backgrounds", () => {
  const haloStrokes = (group: PageSvgElementFragment) =>
    group.children.flatMap(elementFragments).filter((f) => f.attrs.class === "native-atom-label-halo");
  const compositedHalos = (group: PageSvgElementFragment) =>
    group.children.flatMap(elementFragments).filter((f) => f.attrs["data-label-halo-ring"] || f.attrs["data-label-halo-paint"]);

  for (const name of ["pyridinium", "blue-box", "oxathiazinane"] as const) {
    for (const style of ["light", "solid", "vivid"] as const) {
      it(`${name} ${style}: plain polygons and labels drawn straight on the fill without chemistry changes`, () => {
        const { document, object } = ringHaloDocument(name, style);
        const before = JSON.stringify(object);
        const fragments = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
        const rings = nativeMoleculeRings(object);
        const fills = fragments.filter((f) => f.attrs["data-molecule-fill-ring"] === "true");
        expect(fills).toHaveLength(rings.length);
        for (const fill of fills) {
          expect(fill.attrs.d).toBe(rings.find((r) => r.ringKey === fill.attrs["data-ring-key"])!.pathD);
          expect(fill.attrs["fill-rule"]).toBeUndefined();
          expect(String(fill.attrs.d).match(/M/g)).toHaveLength(1);
        }
        expect(fragments.some((f) => f.tag === "pattern")).toBe(false);
        const labels = planMoleculeAtomLabels(object);
        expect(labels.length).toBeGreaterThan(0);
        for (const label of labels) {
          expect(label.backgroundVisible).toBe(false);
          const group = fragments.find((f) => f.key === `label-${object.id}-${label.atom.id}`)!;
          expect(haloStrokes(group)).toHaveLength(0);
          expect(compositedHalos(group)).toHaveLength(0);
          expect(group.children.flatMap(elementFragments).filter((f) => f.attrs.class === "native-atom-label-run"))
            .toHaveLength(label.layout.runs.length);
        }
        expect(JSON.stringify(object)).toBe(before);
      });
    }
  }
  it("preserves transparent and explicitly coloured label backgrounds", () => {
    const { document, object } = ringHaloDocument("oxathiazinane", "solid");
    object.style.atomLabelBackgroundColors = { a1: "transparent", a3: "#fff0c2" };
    const fragments = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
    const oxygen = fragments.find((f) => f.key === `label-${object.id}-a1`)!;
    expect(oxygen.children.flatMap(elementFragments).some((f) => f.attrs.class === "native-atom-label-halo")).toBe(false);
    const sulfur = fragments.find((f) => f.key === `label-${object.id}-a3`)!;
    expect(sulfur.children.flatMap(elementFragments).filter((f) => f.attrs.class === "native-atom-label-halo")
      .every((f) => f.attrs.stroke === "#fff0c2")).toBe(true);
    expect(sulfur.children.flatMap(elementFragments).some((f) => f.attrs["data-label-halo-ring"])).toBe(false);
  });
  it("keeps an explicitly white ring-atom halo while the other labels draw none", () => {
    const { document, object } = ringHaloDocument("oxathiazinane", "solid"); // C1OCSCN1
    object.style.atomLabelBackgroundColors = { a1: "#ffffff" };
    const fragments = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
    const labels = planMoleculeAtomLabels(object);
    expect(labels.map((label) => label.atom.element)).toEqual(["O", "S", "N"]);
    for (const label of labels) {
      const group = fragments.find((f) => f.key === `label-${object.id}-${label.atom.id}`)!;
      const strokes = haloStrokes(group);
      expect(compositedHalos(group)).toHaveLength(0);
      if (label.atom.id === "a1") {
        expect(strokes).toHaveLength(label.layout.runs.length);
        expect(strokes.every((f) => f.attrs.stroke === "#ffffff")).toBe(true);
      } else {
        expect(strokes).toHaveLength(0);
      }
    }
  });
  it.each([
    ["white", true],
    [" WHITE ", true],
    ["rgb(255, 255, 255)", true],
    ["rgba(255,255,255,1)", true],
    ["#ffffff", true],
    ["#FFF", true],
    ["#fff0c2", false],
    ["rgba(255,255,255,0.5)", false]
  ] as const)("respects molecule-wide label background %s", (background, isDefault) => {
    const { document, object } = ringHaloDocument("oxathiazinane", "solid"); // C1OCSCN1
    object.style.atomLabelBackgroundColor = background;
    delete object.style.atomLabelBackgroundColors;
    const fragments = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
    const labels = planMoleculeAtomLabels(object);
    expect(labels.map((label) => label.atom.element)).toEqual(["O", "S", "N"]);
    for (const label of labels) {
      const group = fragments.find((f) => f.key === `label-${object.id}-${label.atom.id}`)!;
      const strokes = haloStrokes(group);
      expect(compositedHalos(group)).toHaveLength(0);
      if (!isDefault) {
        // A colour the user chose: a plain halo of it, as before.
        expect(label.backgroundColor).toBe(background);
        expect(strokes).toHaveLength(label.layout.runs.length);
        expect(strokes.every((f) => f.attrs.stroke === background)).toBe(true);
      } else {
        // Paper white is what every preset stores: no halo.
        expect(label.backgroundVisible).toBe(false);
        expect(strokes).toHaveLength(0);
      }
    }
  });
  it.each(["linear-gradient", "radial-gradient"] as const)("keeps %s paint coordinates on the ring and draws no label halo over it", (kind) => {
    const { document, object } = ringHaloDocument("pyridinium", "solid");
    const ring = nativeMoleculeRings(object)[0]!;
    object.style.ringStyles = { [ring.ringKey]: {
      fillPaint: { kind, units: "object", x1: 0, y1: 0, x2: 1, y2: 1, cx: 0.5, cy: 0.5, r: 0.5,
        stops: [{ offset: 0, color: "#ff0000" }, { offset: 1, color: "#0000ff" }] },
      visualEffects: [{ kind: "sketch" }, { kind: "shadow" }, { kind: "glow" }]
    } };
    const fragments = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
    const gradients = fragments.filter((f) => f.tag === (kind === "linear-gradient" ? "linearGradient" : "radialGradient"));
    expect(gradients).toHaveLength(1);
    expect(gradients[0]!.attrs.gradientUnits).toBe("userSpaceOnUse");
    expect(fragments.some((f) => f.tag === "pattern")).toBe(false);
    const fills = fragments.filter((f) => f.attrs["data-molecule-fill-ring"] === "true");
    expect(fills[0]!.attrs.d).toBe(ring.pathD);
    expect(fills[0]!.attrs.fill).toBe(`url(#${gradients[0]!.attrs.id})`);
    expect(fragments.filter((f) => f.attrs["data-label-halo-ring"] || f.attrs.class === "native-atom-label-halo")).toHaveLength(0);
  });
  it("leaves a carbon-only toluene ring byte-identical to the previous renderer", () => {
    const { document } = ringHaloDocument("toluene", "solid");
    expect(createHash("sha256").update(JSON.stringify(planPageSvgRender(document.pages[0]!))).digest("hex"))
      .toBe("5b269f59fae88ff73ff00173b696d2f7d1fa98489ade008b49ab4f255d073124");
  });
  // The digest changed once, in #655 b: the molecule's N and O labels (Arial) now end their bonds a margin from
  // each glyph's own ink rather than its advance box. Both digests changed again in #655 b r17, and only in the
  // ring corners and chain bends: each unlabelled carbon's join is a miter (or bevel) polygon where it was a disc
  // standing past the lines' outer edges; every other element is unchanged. Both changed again in #655 b r18: each
  // join is a path (a ring corner's or chain bend's one pentagon out to the miter; a branch point's polygon through
  // the lines' corners; else convex pieces), inside the joined outline at any widths, and the unfilled molecule's
  // dashed bond is fitted to whole dashes; every other element is unchanged.
  it("leaves the unfilled renderer byte-identical", () => {
    const plan = planPageSvgRender({ ...createEmptyDocument({ now: "2026-01-01T00:00:00.000Z" }).pages[0]!,
      objects: [sketchRegressionMolecule(false)] });
    expect(createHash("sha256").update(JSON.stringify(plan)).digest("hex"))
      .toBe("71d80feda2d8e697126486741609e06c0d783ea1a07c6f86458fe1f4f3b12329");
  });
});
