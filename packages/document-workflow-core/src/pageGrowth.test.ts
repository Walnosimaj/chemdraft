// #655 b round 24: the page an export draws, shared by the desktop's Page export and the CLI's render-document.

import { describe, expect, it } from "vitest";
import { DocumentObjectSchema, createEmptyDocument, type ChemDraftDocument, type DocumentObject } from "@chemdraft/chem-core";
import { unionLayoutBounds } from "@chemdraft/layout-engine";
import { copyAsPagePaddingPx, expectedPageTranslation, exportPageGrownToContent, pageFitObjectVisualBounds } from "./pageGrowth";

const plus = (id: string, x: number, y: number) => DocumentObjectSchema.parse({ id, type: "plus", x, y, width: 8, height: 8 });

function pageWith(objects: DocumentObject[]): ChemDraftDocument {
  const document = createEmptyDocument({ title: "Page growth", now: "2026-12-20T00:00:00.000Z" });
  return { ...document, pages: [{ ...document.pages[0]!, objects }] };
}
const content = (document: ChemDraftDocument) => {
  const page = document.pages[0]!;
  return unionLayoutBounds(page.objects.map((object) => pageFitObjectVisualBounds(object, page.objects)))!;
};

describe("exportPageGrownToContent", () => {
  it("returns a document whose content fits every page as it is", () => {
    const document = pageWith([plus("a", 20, 20)]);
    expect(exportPageGrownToContent(document)).toBe(document);
    const empty = pageWith([]);
    expect(exportPageGrownToContent(empty)).toBe(empty);
  });

  it("refuses a page to grow whose id another page shares, rather than sizing the wrong page", () => {
    const fits = pageWith([plus("a", 20, 20)]);
    const page = fits.pages[0]!;
    const outgrown = { ...page, objects: [plus("far", page.width + 10, page.height + 30)] };
    const ambiguous: ChemDraftDocument = { ...fits, pages: [page, outgrown] };
    expect(() => exportPageGrownToContent(ambiguous)).toThrow(`Cannot grow page "${page.id}" for export: 2 pages share that id.`);
  });

  it("grows only the sides the content reaches past, by the export frame's margin, and moves nothing for right and bottom", () => {
    const document = pageWith([plus("a", 20, 20)]);
    const page = document.pages[0]!;
    const far = plus("far", page.width + 10, page.height + 30);
    const outgrown = pageWith([plus("a", 20, 20), far]);
    const grown = exportPageGrownToContent(outgrown);
    const bounds = content(outgrown);
    expect(grown.pages[0]!.width).toBeCloseTo(bounds.x + bounds.width + copyAsPagePaddingPx, 6);
    expect(grown.pages[0]!.height).toBeCloseTo(bounds.y + bounds.height + copyAsPagePaddingPx, 6);
    expect(grown.pages[0]!.objects).toStrictEqual(outgrown.pages[0]!.objects);
    // Only the copy changes.
    expect(outgrown.pages[0]!.width).toBe(page.width);
  });

  it("moves every object by one amount when the content reaches past the left or top edge", () => {
    const mechanism = DocumentObjectSchema.parse({ id: "m", type: "mechanism-arrow", x: 0, y: 0, width: 1, height: 1,
      arrowKind: "full-headed", source: { kind: "point", point: { x: -50, y: 40 } }, target: { kind: "point", point: { x: 30, y: 60 } },
      controlPoints: [{ x: -10, y: -40 }] });
    const graphic = DocumentObjectSchema.parse({ id: "g", type: "graphic", graphicKind: "path", x: 60, y: 70, width: 40, height: 20,
      data: { lineStart: { x: 60, y: 70 }, lineEnd: { x: 100, y: 90 } } });
    const outgrown = pageWith([mechanism, graphic, plus("p", 200, 200)]);
    const before = content(outgrown);
    expect(before.x).toBeLessThan(0);
    expect(before.y).toBeLessThan(0);
    const grown = exportPageGrownToContent(outgrown);
    const dx = copyAsPagePaddingPx - before.x, dy = copyAsPagePaddingPx - before.y;
    expect(grown.pages[0]!.objects).toStrictEqual(outgrown.pages[0]!.objects.map((object) => expectedPageTranslation(object, dx, dy)));
    const after = content(grown);
    expect(after.x).toBeCloseTo(copyAsPagePaddingPx, 6);
    expect(after.y).toBeCloseTo(copyAsPagePaddingPx, 6);
    expect(after.x + after.width).toBeLessThanOrEqual(grown.pages[0]!.width + 1e-6);
    expect(after.y + after.height).toBeLessThanOrEqual(grown.pages[0]!.height + 1e-6);
  });
});
