import { describe, expect, it } from "vitest";
import { createEmptyDocument, type ChemDraftDocument, type GraphicObject } from "@chemdraft/chem-core";
import { STACK_TOLERANCE, visiblePaintOrder } from "./dropStacking";
import {
  DROP_CASCADE_OFFSET, DROP_FIT_PAGE_FRACTION, SEPARATION_TRIES, arrangeDroppedImages, insertDroppedImages, placeDroppedImages,
  type ArrangementWork
} from "./insertDroppedImages";
import { MAX_DROPPED_IMAGES } from "./dropFiles";
import type { PreparedDroppedImage } from "./prepareDroppedImage";
import { PNG_1X1_BASE64, pngWithSize } from "./testFixtures";

const page = { width: 800, height: 600 };

describe("placeDroppedImages", () => {
  it("centres the first picture on the drop point at natural size", () => {
    expect(placeDroppedImages(page, { x: 400, y: 300 }, [{ width: 100, height: 50 }]))
      .toEqual([{ x: 350, y: 275, width: 100, height: 50, scaled: false }]);
  });

  it("scales a picture larger than the page's centred margin box down uniformly into it, never up", () => {
    expect(DROP_FIT_PAGE_FRACTION).toBe(0.8);
    const [frame] = placeDroppedImages(page, { x: 400, y: 300 }, [{ width: 1600, height: 400 }]);
    // The box is 640 × 480 at (80, 60).
    expect(frame).toEqual({ x: 80, y: 220, width: 640, height: 160, scaled: true });
    expect(placeDroppedImages(page, { x: 0, y: 0 }, [{ width: 2, height: 2 }])[0]).toMatchObject({ width: 2, height: 2 });
    // Just over the box in one direction is enough to shrink it.
    expect(placeDroppedImages(page, { x: 400, y: 300 }, [{ width: 700, height: 100 }])[0])
      .toEqual({ x: 80, y: 300 - 100 * 640 / 700 / 2, width: 640, height: 100 * 640 / 700, scaled: true });
  });

  it("lands a page-sized photo with a margin on every side, wherever it is dropped (owner rule, 2026-11-27)", () => {
    // The hands-on case: a 2448 × 3264 portrait photo on a US Letter page once landed at 792 × 1056, edge to edge.
    const letter = { width: 816, height: 1056 };
    for (const point of [{ x: 408, y: 528 }, { x: 0, y: 0 }, { x: 816, y: 1056 }, { x: 10, y: 900 }]) {
      const [frame] = placeDroppedImages(letter, point, [{ width: 2448, height: 3264 }]);
      expect(frame!.scaled).toBe(true);
      expect(frame!.width / frame!.height).toBeCloseTo(2448 / 3264, 9);
      expect(frame!.height).toBeCloseTo(1056 * 0.8, 9);
      expect(frame!.y).toBeCloseTo(1056 * 0.1, 9);
      expect(frame!.x).toBeGreaterThanOrEqual(816 * 0.1 - 1e-9);
      expect(frame!.x + frame!.width).toBeLessThanOrEqual(816 * 0.9 + 1e-9);
    }
    const [centred] = placeDroppedImages(letter, { x: 408, y: 528 }, [{ width: 2448, height: 3264 }]);
    expect(centred!.x).toBeCloseTo(91.2, 9);
    expect(centred!.width).toBeCloseTo(633.6, 9);
  });

  it("shifts a picture near the edge so it lies wholly on the page", () => {
    expect(placeDroppedImages(page, { x: 790, y: 5 }, [{ width: 100, height: 50 }])[0]).toEqual({ x: 700, y: 0, width: 100, height: 50, scaled: false });
  });

  it("cascades further pictures by a constant offset, still on the page", () => {
    const frames = placeDroppedImages(page, { x: 100, y: 100 }, [{ width: 40, height: 40 }, { width: 40, height: 40 }, { width: 40, height: 40 }]);
    expect(frames.map(frame => [frame.x, frame.y])).toEqual([[80, 80], [80 + DROP_CASCADE_OFFSET, 80 + DROP_CASCADE_OFFSET], [80 + 2 * DROP_CASCADE_OFFSET, 80 + 2 * DROP_CASCADE_OFFSET]]);
  });

  it("cascades up and left near the bottom-right corner instead of stacking pictures", () => {
    const edge = placeDroppedImages(page, { x: 780, y: 580 }, [{ width: 40, height: 40 }, { width: 40, height: 40 }]);
    expect(edge.map(frame => [frame.x, frame.y])).toEqual([[760, 560], [760 - DROP_CASCADE_OFFSET, 560 - DROP_CASCADE_OFFSET]]);
    // Right edge only: down as usual, but left.
    const right = placeDroppedImages(page, { x: 780, y: 100 }, [{ width: 40, height: 40 }, { width: 40, height: 40 }]);
    expect(right.map(frame => [frame.x, frame.y])).toEqual([[760, 80], [760 - DROP_CASCADE_OFFSET, 80 + DROP_CASCADE_OFFSET]]);
  });

  it("keeps every picture at its own position while the page has room, shrinking the step if it must", () => {
    const sizes = Array.from({ length: 50 }, () => ({ width: 100, height: 100 }));
    const frames = placeDroppedImages(page, { x: 400, y: 300 }, sizes);
    expect(new Set(frames.map(frame => `${frame.x},${frame.y}`)).size).toBe(50);
    for (const frame of frames) {
      expect(frame.x).toBeGreaterThanOrEqual(0);
      expect(frame.y).toBeGreaterThanOrEqual(0);
      expect(frame.x + frame.width).toBeLessThanOrEqual(page.width + 1e-9);
      expect(frame.y + frame.height).toBeLessThanOrEqual(page.height + 1e-9);
    }
    // A picture as large as the page fills the margin box and leaves no room: only then do pictures share a position.
    const full = placeDroppedImages(page, { x: 400, y: 300 }, [page, page]);
    expect(full.map(frame => [frame.x, frame.y])).toEqual([[80, 60], [80, 60]]);
  });

  it("keeps the first of many pictures centred on the drop point, shrinking later steps instead", () => {
    const sizes = Array.from({ length: 20 }, () => ({ width: 100, height: 100 }));
    const frames = placeDroppedImages(page, { x: 400, y: 300 }, sizes);
    expect(frames[0]).toMatchObject({ x: 350, y: 250 });
    expect(new Set(frames.map(frame => `${frame.x},${frame.y}`)).size).toBe(20);
    for (const frame of frames) {
      expect(frame.x).toBeGreaterThanOrEqual(0);
      expect(frame.y).toBeGreaterThanOrEqual(0);
      expect(frame.x + frame.width).toBeLessThanOrEqual(page.width + 1e-9);
      expect(frame.y + frame.height).toBeLessThanOrEqual(page.height + 1e-9);
    }
    // Near the bottom edge with room only above: the first stays put, the rest go up.
    const low = placeDroppedImages(page, { x: 100, y: 500 }, sizes.slice(0, 6));
    expect(low[0]).toMatchObject({ x: 50, y: 450 });
    expect(low[5]).toMatchObject({ x: 50 + 5 * DROP_CASCADE_OFFSET, y: 450 - 5 * DROP_CASCADE_OFFSET });
  });
});

describe("placeDroppedImages with mixed sizes", () => {
  it("gives small pictures their own positions beside one that fills the page", () => {
    // Top-left corners cascade (owner decision QN-10, 2026-11-30): the small pictures start from the
    // shrunk picture's corner in the margin box, not near the drop point, so each earlier picture keeps
    // a strip along its top and left edges that no later one covers.
    const frames = placeDroppedImages(page, { x: 400, y: 300 }, [page, { width: 40, height: 40 }, { width: 40, height: 40 }]);
    expect(frames.map(frame => [frame.x, frame.y])).toEqual([[80, 60], [104, 84], [128, 108]]);
  });

  it("leaves a strip above and to the left of every later picture in a five-size cascade", () => {
    const sizes = [
      { width: 40, height: 60 }, { width: 120, height: 40 }, { width: 60, height: 180 },
      { width: 400, height: 300 }, { width: 200, height: 120 }
    ];
    const frames = placeDroppedImages(page, { x: 200, y: 150 }, sizes);
    expect(frames[0]).toMatchObject({ x: 180, y: 120 });
    expect(frames.map(({ width, height }) => ({ width, height }))).toEqual(sizes);
    for (const [index, frame] of frames.entries()) {
      for (const later of frames.slice(index + 1)) {
        expect(later.x - frame.x).toBeGreaterThanOrEqual(DROP_CASCADE_OFFSET);
        expect(later.y - frame.y).toBeGreaterThanOrEqual(DROP_CASCADE_OFFSET);
      }
    }
  });

  it("keeps each picture within its own room, with distinct positions for every picture that has room", () => {
    const sizes = [{ width: 790, height: 590 }, ...Array.from({ length: 10 }, () => ({ width: 40, height: 40 })), { width: 600, height: 100 }];
    const frames = placeDroppedImages(page, { x: 780, y: 580 }, sizes);
    for (const frame of frames) {
      expect(frame.x).toBeGreaterThanOrEqual(0);
      expect(frame.y).toBeGreaterThanOrEqual(0);
      expect(frame.x + frame.width).toBeLessThanOrEqual(page.width + 1e-9);
      expect(frame.y + frame.height).toBeLessThanOrEqual(page.height + 1e-9);
    }
    const small = frames.slice(1, 11).map(frame => `${frame.x},${frame.y}`);
    expect(new Set(small).size).toBe(10);
  });

  it("keeps large pictures of the same size distinct when reversing at a page edge", () => {
    // 600 × 400 fits the 640 × 480 margin box, so these pictures keep their size and the whole page.
    const sizes = [{ width: 40, height: 40 }, ...Array.from({ length: 14 }, () => ({ width: 600, height: 400 }))];
    const frames = placeDroppedImages(page, { x: 780, y: 580 }, sizes);
    expect(frames[0]).toMatchObject({ x: 760, y: 560 });
    expect(new Set(frames.map(({ x, y }) => `${x},${y}`)).size).toBe(sizes.length);
    const last = frames.at(-1)!;
    expect(Math.abs(last.x)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(last.y)).toBeLessThanOrEqual(1e-9);
    expect(frames.map(({ width, height, scaled }) => ({ width, height, scaled })))
      .toEqual(sizes.map(({ width, height }) => ({ width, height, scaled: false })));
  });
});

describe("insertDroppedImages", () => {
  const image = (name: string, overrides: Partial<PreparedDroppedImage> = {}): PreparedDroppedImage =>
    ({ name, mimeType: "image/png", dataBase64: PNG_1X1_BASE64, notes: [], ...overrides });

  it("adds every picture and selects them in one change, with fresh ids", () => {
    const document = createEmptyDocument({ title: "Drop" });
    const result = insertDroppedImages(document, [image("a.png"), image("b.png")], { x: 200, y: 200 });
    const pictures = result.document.pages[0]!.objects as GraphicObject[];
    expect(pictures.map(object => object.id)).toEqual(result.objectIds);
    expect(new Set(result.objectIds).size).toBe(2);
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
    expect(pictures.map(object => [object.graphicKind, object.x, object.y, object.width, object.height]))
      .toEqual([["image", 199.5, 199.5, 1, 1], ["image", 199.5 + DROP_CASCADE_OFFSET, 199.5 + DROP_CASCADE_OFFSET, 1, 1]]);
    expect(document.pages[0]!.objects).toHaveLength(0);
  });

  it("keeps a downscaled picture's original drawn size and reports pictures shrunk to the page", () => {
    const document = createEmptyDocument({ title: "Drop" });
    const big = btoa(String.fromCharCode(...pngWithSize(4000, 10)));
    const result = insertDroppedImages(document, [image("small.png", { naturalSize: { width: 30, height: 20 } }), image("big.png", { dataBase64: big })],
      { x: 100, y: 100 });
    const [small, wide] = result.document.pages[0]!.objects as GraphicObject[];
    expect([small!.width, small!.height]).toEqual([30, 20]);
    expect(small!.data.image?.pixelWidth).toBe(1);
    const boxWidth = result.document.pages[0]!.width * DROP_FIT_PAGE_FRACTION;
    expect(wide!.width).toBeCloseTo(boxWidth);
    expect(wide!.height).toBeCloseTo(10 * boxWidth / 4000);
    expect(result.scaledToPage).toEqual(["big.png"]);
  });

  it("keeps a later large picture behind a smaller one it would hide in an up-left cascade", () => {
    const document = createEmptyDocument({ title: "Drop" });
    const page = document.pages[0]!;
    const result = insertDroppedImages(document, [
      image("small.png", { naturalSize: { width: 40, height: 40 } }),
      image("large.png", { naturalSize: { width: 300, height: 300 } })
    ], { x: page.width - 50, y: page.height - 50 });
    const [large, small] = result.document.pages[0]!.objects as GraphicObject[];
    expect([large!.id, small!.id]).toEqual([...result.objectIds].reverse());
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
    expect(small).toMatchObject({ x: page.width - 70, y: page.height - 70, width: 40, height: 40 });
    expect(large).toMatchObject({
      x: page.width - 300 - DROP_CASCADE_OFFSET, y: page.height - 300 - DROP_CASCADE_OFFSET, width: 300, height: 300
    });
  });
});

interface Box { x: number; y: number; width: number; height: number }

/** `box` minus `cut`: up to four boxes, exactly. */
function subtractBox(box: Box, cut: Box): Box[] {
  const left = Math.max(box.x, cut.x);
  const right = Math.min(box.x + box.width, cut.x + cut.width);
  const top = Math.max(box.y, cut.y);
  const bottom = Math.min(box.y + box.height, cut.y + cut.height);
  if (left >= right || top >= bottom) return [box];
  const pieces: Box[] = [
    { x: box.x, y: box.y, width: left - box.x, height: box.height },
    { x: right, y: box.y, width: box.x + box.width - right, height: box.height },
    { x: left, y: box.y, width: right - left, height: top - box.y },
    { x: left, y: bottom, width: right - left, height: box.y + box.height - bottom }
  ];
  return pieces.filter(piece => piece.width > 0 && piece.height > 0);
}

const identical = (a: Box, b: Box) =>
  [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height].every(difference => Math.abs(difference) <= 1e-9);

/**
 * For each picture on the page, bottom to top: the width of its widest visible strip, a piece of the
 * picture no picture painted above it covers (unless that one has its very frame). A strip counts
 * only when it is also taller than `STACK_TOLERANCE`; the check below needs each width to exceed it.
 */
function visibleStripWidths(pictures: readonly Box[]): number[] {
  return pictures.map((picture, index) => {
    let pieces = [{ x: picture.x, y: picture.y, width: picture.width, height: picture.height }];
    for (const above of pictures.slice(index + 1)) {
      if (!identical(above, picture)) pieces = pieces.flatMap(piece => subtractBox(piece, above));
    }
    return Math.max(0, ...pieces.filter(piece => piece.height > STACK_TOLERANCE).map(piece => piece.width));
  });
}

describe("every picture of a drop keeps visible area", () => {
  const image = (name: string, width: number, height: number): PreparedDroppedImage =>
    ({ name, mimeType: "image/png", dataBase64: PNG_1X1_BASE64, notes: [], naturalSize: { width, height } });
  const onPage = (width: number, height: number): ChemDraftDocument => {
    const document = createEmptyDocument({ title: "Drop" });
    const page = document.pages[0]!;
    return { ...document, pages: [{ ...page, width, height, layout: { ...page.layout!, widthPx: width, heightPx: height } }] };
  };
  const pictures = (document: ChemDraftDocument) => document.pages[0]!.objects as GraphicObject[];
  const paintOrderOf = (result: { document: ChemDraftDocument; objectIds: string[] }) =>
    pictures(result.document).map(object => result.objectIds.indexOf(object.id));

  it("paints a narrow picture above the wider one two others would hide between them", () => {
    // All three shrink into the 640 × 480 margin box: 80, 160 and 600 wide, 480 high.
    const sizes = [{ width: 160, height: 960 }, { width: 320, height: 960 }, { width: 1200, height: 960 }];
    const cascade = placeDroppedImages(page, { x: 660, y: 300 }, sizes);
    expect(cascade.map(({ x, y, width, height }) => [x, y, width, height]))
      .toEqual([[620, 60, 80, 480], [540, 60, 160, 480], [80, 60, 600, 480]]);
    const arranged = arrangeDroppedImages(page, { x: 660, y: 300 }, sizes);
    // The cascade is kept: these pictures only change paint order.
    expect(arranged.frames).toEqual(cascade);
    expect(arranged.paintOrder).toEqual([2, 1, 0]);
    expect(arranged.stacked).toEqual([]);
    const result = insertDroppedImages(onPage(800, 600), sizes.map(({ width, height }) => image(`${width}.png`, width, height)), { x: 660, y: 300 });
    const painted = pictures(result.document);
    expect(paintOrderOf(result)).toEqual([2, 1, 0]);
    for (const width of visibleStripWidths(painted)) expect(width).toBeGreaterThan(STACK_TOLERANCE);
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
    expect(result.objectIds.map(id => painted.find(object => object.id === id)!.width)).toEqual([80, 160, 600]);
  });

  it("gives pictures a shared corner when no paint order of the cascade leaves each one visible", () => {
    // They shrink to 20, 620 and 640 wide, 480 high: the cascade puts the 20 and 620 wide pictures
    // side by side, tiling the box-sized one.
    const sizes = [{ width: 40, height: 960 }, { width: 1240, height: 960 }, { width: 1600, height: 1200 }];
    const cascade = placeDroppedImages(page, { x: 85, y: 300 }, sizes);
    expect(cascade.map(({ x, width }) => [x, width])).toEqual([[80, 20], [100, 620], [80, 640]]);
    expect(visiblePaintOrder(cascade)).toBeUndefined();
    const arranged = arrangeDroppedImages(page, { x: 85, y: 300 }, sizes);
    expect(arranged.frames.map(({ x, y }) => [x, y])).toEqual([[80, 60], [80, 60], [80, 60]]);
    expect(arranged.paintOrder).toEqual([2, 1, 0]);
    const result = insertDroppedImages(onPage(800, 600), sizes.map(({ width, height }) => image(`${width}.png`, width, height)), { x: 85, y: 300 });
    const painted = pictures(result.document);
    expect(paintOrderOf(result)).toEqual([2, 1, 0]);
    expect(painted.map(({ x, y, width }) => [x, y, width])).toEqual([[80, 60, 640], [80, 60, 620], [80, 60, 20]]);
    for (const width of visibleStripWidths(painted)) expect(width).toBeGreaterThan(STACK_TOLERANCE);
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
  });

  it("moves a copy that would share its twin's frame by a whole cascade step, keeping the rest visible", () => {
    // No paint order of the cascade works, so every picture takes one corner: the two 20 wide copies
    // would share a frame. Places are tried in step order, whole cascade steps first, and the first
    // one that leaves every picture visible is taken: here, one whole step to the right.
    const sizes = [{ width: 40, height: 960 }, { width: 1240, height: 960 }, { width: 1600, height: 1200 }, { width: 40, height: 960 }];
    expect(visiblePaintOrder(placeDroppedImages(page, { x: 85, y: 300 }, sizes))).toBeUndefined();
    const arranged = arrangeDroppedImages(page, { x: 85, y: 300 }, sizes);
    expect(arranged.stacked).toEqual([]);
    expect(arranged.frames.map(({ x, y }) => [x, y])).toEqual([[80, 60], [80, 60], [80, 60], [80 + DROP_CASCADE_OFFSET, 60]]);
    const result = insertDroppedImages(onPage(800, 600), sizes.map(({ width, height }, index) => image(`${index}.png`, width, height)), { x: 85, y: 300 });
    const painted = pictures(result.document);
    for (const width of visibleStripWidths(painted)) expect(width).toBeGreaterThan(STACK_TOLERANCE);
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
  });

  it("takes the first place in step order, not the smallest move that passes the tolerance", () => {
    // The 40.4 wide picture shrinks to 20.2, so the second 20 wide copy (picture 4) must move. A move
    // of 0.1 point would pass the tolerance (it would leave picture 0 visible only as a 0.1 wide
    // strip), but the search takes the first place in step order: a whole cascade step of 24 points,
    // which leaves picture 0 fully visible.
    const sizes = [{ width: 40, height: 960 }, { width: 1240, height: 960 }, { width: 1600, height: 1200 }, { width: 40.4, height: 960 }, { width: 40, height: 960 }];
    const arranged = arrangeDroppedImages(page, { x: 85, y: 300 }, sizes);
    expect(arranged.stacked).toEqual([]);
    const moved = arranged.frames[4]!;
    expect(Math.hypot(moved.x - arranged.frames[0]!.x, moved.y - arranged.frames[0]!.y)).toBeCloseTo(DROP_CASCADE_OFFSET, 9);
    expect(moved.x - arranged.frames[0]!.x).toBeCloseTo(DROP_CASCADE_OFFSET, 9);
    const result = insertDroppedImages(onPage(800, 600), sizes.map(({ width, height }, index) => image(`${index}.png`, width, height)), { x: 85, y: 300 });
    const painted = pictures(result.document);
    const picture0 = painted.find(object => object.id === result.objectIds[0])!;
    const widths = visibleStripWidths(painted);
    expect(widths[painted.indexOf(picture0)]).toBeCloseTo(picture0.width, 9);
    for (const width of widths) expect(width).toBeGreaterThan(STACK_TOLERANCE);
  });

  it("bounds the search's work at the most pictures one drop can hold", () => {
    // Crowded drops of the most pictures one drop holds. A picture that cannot keep an edge of its own
    // searches for a place: it tries at most `SEPARATION_TRIES` places, one paint-order check each, and
    // the first of the 50 never searches, so a drop makes at most 49 * 256 checks. The work is counted
    // through `ArrangementWork`, never timed.
    const bound = (MAX_DROPPED_IMAGES - 1) * SEPARATION_TRIES;
    const crowd = (size: (index: number) => { width: number; height: number }) =>
      Array.from({ length: MAX_DROPPED_IMAGES }, (_, index) => size(index));
    // 47 narrow copies and two pictures that tile the margin box with the first: no order of the
    // cascade works, so every picture takes one corner, and each copy needs a place of its own.
    const narrowCopies = crowd(index => index === 1 ? { width: 1240, height: 960 } : index === 2 ? { width: 1600, height: 1200 } : { width: 40, height: 960 });
    const mixedCopies = crowd(index => index === 1 ? { width: 1240, height: 960 } : index === 2 ? { width: 1600, height: 1200 }
      : index % 3 ? { width: 40, height: 960 } : { width: 60 + index, height: 900 });
    const crowds = [
      { name: "narrow copies", sizes: narrowCopies, point: { x: 85, y: 300 }, searches: true },
      { name: "narrow copies at the corner", sizes: narrowCopies, point: { x: 800, y: 600 }, searches: true },
      { name: "narrow and mixed copies", sizes: mixedCopies, point: { x: 85, y: 300 }, searches: true },
      // Pictures that fill the margin box have no room to move, so their search has no places to try.
      { name: "fifty box-sized", sizes: crowd(() => ({ width: 800, height: 600 })), point: { x: 400, y: 300 }, searches: false }
    ];
    for (const { name, sizes, point, searches } of crowds) {
      expect(sizes, name).toHaveLength(MAX_DROPPED_IMAGES);
      const work: ArrangementWork = { trials: 0 };
      const arranged = arrangeDroppedImages(page, point, sizes, DROP_CASCADE_OFFSET, work);
      expect(arranged.frames, name).toHaveLength(MAX_DROPPED_IMAGES);
      expect(work.trials, name).toBeLessThanOrEqual(bound);
      // The bound is not met by doing nothing: the crowds that search really did.
      if (searches) expect(work.trials, name).toBeGreaterThanOrEqual(MAX_DROPPED_IMAGES / 2);
    }
  });

  it("stops a search that finds no place after exactly SEPARATION_TRIES paint-order checks", () => {
    // A picture 100 wide and 1e-7 high can never keep visible area (a strip must be taller than
    // `STACK_TOLERANCE`), so no paint order exists for any place a copy could take: every check fails.
    // The eight pictures of distinct sizes give the copy far more than `SEPARATION_TRIES` places to
    // try (every edge of theirs is a place), so only the cap ends its search. Without the cap it
    // would make a check for every place and the count would be larger.
    const distinct = Array.from({ length: 8 }, (_, index) => ({ width: 30 + 7 * index, height: 40 + 3 * index }));
    const sizes = [{ width: 100, height: 1e-7 }, ...distinct, distinct[5]!];
    const work: ArrangementWork = { trials: 0 };
    const arranged = arrangeDroppedImages(page, { x: 400, y: 300 }, sizes, DROP_CASCADE_OFFSET, work);
    expect(work.trials).toBe(SEPARATION_TRIES);
    // The copy (picture 9) found no place, so it stays stacked with the picture it copies (picture 6).
    expect(arranged.stacked).toEqual([[6, 9]]);
    expect(arranged.frames).toHaveLength(sizes.length);
  });

  it("keeps pictures as large as the page stacked in the margin box", () => {
    const sizes = [{ width: 800, height: 600 }, { width: 50, height: 50 }, { width: 1600, height: 1200 }, { width: 800, height: 600 }];
    const result = insertDroppedImages(onPage(800, 600), sizes.map(({ width, height }, index) => image(`${index}.png`, width, height)), { x: 400, y: 300 });
    const painted = pictures(result.document);
    for (const index of [0, 2, 3]) {
      expect(painted.find(object => object.id === result.objectIds[index])).toMatchObject({ x: 80, y: 60, width: 640, height: 480 });
    }
    expect(paintOrderOf(result).at(-1)).toBe(1);
    expect(visibleStripWidths(painted).at(-1)).toBeGreaterThan(STACK_TOLERANCE);
    expect(arrangeDroppedImages(page, { x: 400, y: 300 }, sizes).stacked).toEqual([[0, 2, 3]]);
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
  });

  it("holds over many mixed sizes, page sizes and drop points, with the selection in drop order", () => {
    // Deterministic: mulberry32.
    let seed = 0x5eed1234;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
    const between = (low: number, high: number) => Math.round(low + random() * (high - low));
    let reordered = 0;
    let sharedCorner = 0;
    let separated = 0;
    for (let trial = 0; trial < 1500; trial++) {
      const page = pick([{ width: 800, height: 600 }, { width: 612, height: 792 }, { width: between(80, 2000), height: between(80, 2000) }]);
      const count = random() < 0.1 ? between(9, 20) : between(1, 8);
      const sizes: Array<{ width: number; height: number }> = [];
      for (let index = 0; index < count; index++) {
        const side = (extent: number) => pick([
          between(1, 30), between(20, Math.max(20, extent / 2)), between(extent / 2, extent), extent, extent - between(1, 30),
          between(extent, 3 * extent)
        ]);
        sizes.push(index && random() < 0.15 ? { ...sizes[between(0, index - 1)]! } : { width: Math.max(1, side(page.width)), height: Math.max(1, side(page.height)) });
      }
      const coordinate = (extent: number) => pick([between(0, extent), 0, extent, between(extent - 40, extent), between(0, 40), between(-50, extent + 50)]);
      const point = { x: coordinate(page.width), y: coordinate(page.height) };
      const box = {
        x: page.width * (1 - DROP_FIT_PAGE_FRACTION) / 2, y: page.height * (1 - DROP_FIT_PAGE_FRACTION) / 2,
        width: page.width * DROP_FIT_PAGE_FRACTION, height: page.height * DROP_FIT_PAGE_FRACTION
      };
      const cascade = placeDroppedImages(page, point, sizes);
      const order = visiblePaintOrder(cascade);
      if (!order) sharedCorner++;
      else if (order.some((index, at) => index !== at)) reordered++;
      const result = insertDroppedImages(onPage(page.width, page.height), sizes.map(({ width, height }, index) => image(`${index}.png`, width, height)), point);
      const painted = pictures(result.document);
      const context = JSON.stringify({ page, point, sizes });
      const widths = visibleStripWidths(painted);
      for (const [index, width] of widths.entries()) {
        const frame = painted[index]!;
        expect(width, `${context}: picture ${frame.id}`).toBeGreaterThan(STACK_TOLERANCE);
        expect(frame.x, context).toBeGreaterThanOrEqual(0);
        expect(frame.y, context).toBeGreaterThanOrEqual(0);
        expect(frame.x + frame.width, context).toBeLessThanOrEqual(page.width + 1e-9);
        expect(frame.y + frame.height, context).toBeLessThanOrEqual(page.height + 1e-9);
      }
      expect(result.document.selection.objectIds, context).toEqual(result.objectIds);
      const arranged = arrangeDroppedImages(page, point, sizes);
      expect(result.objectIds.map(id => painted.find(object => object.id === id)!), context)
        .toMatchObject(arranged.frames.map(({ x, y, width, height }) => ({ x, y, width, height })));
      for (const frame of arranged.frames.filter(frame => frame.scaled)) {
        expect(frame.x, context).toBeGreaterThanOrEqual(box.x - 1e-9);
        expect(frame.y, context).toBeGreaterThanOrEqual(box.y - 1e-9);
        expect(frame.x + frame.width, context).toBeLessThanOrEqual(box.x + box.width + 1e-9);
        expect(frame.y + frame.height, context).toBeLessThanOrEqual(box.y + box.height + 1e-9);
      }
      // Pictures share a frame only when it fills the margin box, and the arrangement lists every one of them.
      const stacked = arranged.frames.flatMap((frame, index) =>
        arranged.frames.some((other, at) => at !== index && identical(other, frame)) ? [index] : []);
      expect(arranged.stacked.flat().sort((a, b) => a - b), context).toEqual(stacked);
      for (const index of stacked) expect(identical(arranged.frames[index]!, box), `${context}: stacked ${index}`).toBe(true);
      // Wherever the cascade can be ordered and no two of its pictures coincide, it is kept as placed.
      const coincident = cascade.some((frame, index) => cascade.some((other, at) => at !== index && identical(other, frame)));
      if (order && !coincident) expect(arranged.frames, context).toEqual(cascade);
      if (arranged.frames.some((frame, index) => !identical(frame, (order ? cascade : arranged.frames)[index]!)) && stacked.length < count) separated++;
    }
    // Every repair is exercised.
    expect(reordered).toBeGreaterThan(20);
    expect(sharedCorner).toBeGreaterThan(0);
    expect(separated).toBeGreaterThan(0);
  });
});
