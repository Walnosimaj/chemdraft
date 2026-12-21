// Bonds end a margin short of each label's ink and labels draw no outline by default (GitHub #655).
// The SVG is serialized from the canvas's own plan (`planPageSvgRender`); PDF and PNG are drawn from
// that SVG. So the export draws exactly the bond ends the canvas does, with no halo.

import { Acs1996StylePreset, applyPatch, createEmptyDocument, stylePresetToObjectStyle, type MoleculeObject } from "@chemdraft/chem-core";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import { planPageSvgRender } from "@chemdraft/layout-engine";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { exportDocumentToSvg } from "./svg";

const timestamp = "2026-12-18T00:00:00.000Z";
const bondLength = Acs1996StylePreset.drawing.bondLengthPx;

/** Nitrobenzene at the ACS preset: N+ bonded to O- and =O, drawn on the ring's right. */
function nitrobenzene(style: MoleculeObject["style"] = {}): MoleculeObject {
  const ring = Array.from({ length: 6 }, (_, index) => {
    const angle = Math.PI + (Math.PI / 3) * index;
    return { id: `c${index}`, element: "C", x: 200 + bondLength * Math.cos(angle), y: 200 + bondLength * Math.sin(angle), formalCharge: 0 };
  });
  return {
    id: "mol_nitro", type: "molecule", x: 160, y: 160, width: 120, height: 80, rotation: 0,
    style: { ...stylePresetToObjectStyle(Acs1996StylePreset), ...style },
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: [
      ...ring,
      { id: "n", element: "N", x: 200 + 2 * bondLength, y: 200, formalCharge: 1 },
      { id: "o1", element: "O", x: 200 + 2.5 * bondLength, y: 200 - bondLength * Math.sqrt(3) / 2, formalCharge: -1 },
      { id: "o2", element: "O", x: 200 + 2.5 * bondLength, y: 200 + bondLength * Math.sqrt(3) / 2, formalCharge: 0 }
    ],
    bonds: [
      ...ring.map((atom, index) => ({
        id: `r${index}`, fromAtomId: atom.id, toAtomId: `c${(index + 1) % 6}`, order: index % 2 ? "double" as const : "single" as const
      })),
      { id: "cn", fromAtomId: "c3", toAtomId: "n", order: "single" },
      { id: "no1", fromAtomId: "n", toAtomId: "o1", order: "single" },
      { id: "no2", fromAtomId: "n", toAtomId: "o2", order: "double" }
    ]
  };
}

function exported(object: MoleculeObject) {
  const document = applyPatch(createEmptyDocument({ now: timestamp }), { op: "addObject", pageId: "page_001", object }, { now: timestamp });
  const svg = exportDocumentToSvg(document).contents;
  return { document, svg, dom: new JSDOM(svg, { contentType: "image/svg+xml" }).window.document };
}

describe("label bond ends and outlines in export", () => {
  it("exports the canvas's own bond ends and draws no label outline by default", () => {
    const { document, svg, dom } = exported(nitrobenzene());
    expect(svg).not.toContain("native-atom-label-halo");
    expect(svg).not.toContain("data-label-halo");
    // A halo was a stroked, aria-hidden copy of the label's text under its fill.
    expect(dom.querySelectorAll("text[aria-hidden]")).toHaveLength(0);
    expect(dom.querySelectorAll("text[data-atom-label-run]").length).toBeGreaterThan(0);

    const planned = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments)
      .filter((fragment) => fragment.tag === "line" && String(fragment.attrs.class).includes("native-bond-line"));
    const lines = [...dom.querySelectorAll("line[data-bond-id][data-bond-segment]")];
    expect(lines).toHaveLength(planned.length);
    for (const [index, line] of lines.entries()) {
      const plan = planned[index]!;
      expect(line.getAttribute("data-bond-id")).toBe(plan.attrs["data-bond-id"]);
      for (const name of ["x1", "y1", "x2", "y2"]) {
        expect(Number(line.getAttribute(name))).toBeCloseTo(Number(plan.attrs[name]), 3);
      }
    }
    // The N-O and C-N bonds all keep a visible length.
    for (const bondId of ["cn", "no1", "no2"]) {
      for (const line of lines.filter((candidate) => candidate.getAttribute("data-bond-id") === bondId)) {
        const length = Math.hypot(Number(line.getAttribute("x2")) - Number(line.getAttribute("x1")),
          Number(line.getAttribute("y2")) - Number(line.getAttribute("y1")));
        expect(length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps a label background the user set as its outline", () => {
    const { dom } = exported(nitrobenzene({ atomLabelBackgroundColors: { n: "#fff0c2" } }));
    const outlines = [...dom.querySelectorAll("text[aria-hidden]")];
    expect(outlines.length).toBeGreaterThan(0);
    expect(outlines.every((text) => text.getAttribute("stroke") === "#fff0c2")).toBe(true);
    expect(outlines.every((text) => text.closest("[data-atom-label]")?.getAttribute("data-atom-label") === "N+")).toBe(true);
  });
});
