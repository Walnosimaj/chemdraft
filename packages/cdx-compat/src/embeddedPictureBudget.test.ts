import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import type { FlateStreamHandler } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, DocumentObject, UnknownCompatibilityObject } from "@chemdraft/chem-core";
import {
  INFLATE_SLICE_BYTES, MAX_DEFLATE_EXPANSION, MAX_INFLATE_OVERSHOOT_BYTES, MAX_PNG_IDAT_CHUNKS, PNG_SURPLUS_IMAGE_DATA_BYTES, sliceReservation
} from "./embeddedPictureChecks";
import { embeddedPictureCheckBudget, readEmbeddedPicture, type EmbeddedPictureCheckBudget } from "./embeddedPictures";
import {
  EMBEDDED_PICTURE_CHECK_BUDGET_BYTES, importCdx, openChemDraftPayload, type ChemDraftOpenResult
} from "./index";
import { DHT, DQT, JFIF, SCAN, SOS, cdxml, embedded, hexUpper, jpeg, jpegOf, png, pngChunk, segment, type ReleaseFixture } from "./testSupport/embeddedPictureCases";

// The bound is checked by counting what is inflated, not by timing: every Inflate the checks make
// reports each piece of output here before the checks see it. `unreported` counts output a push wrote
// and never handed over because it threw first (a stored block is copied before its NLEN is checked):
// fflate's `s.b` is the output written so far, so it is read before and after the push.
const inflated = vi.hoisted(() => ({ bytes: 0, unreported: 0 }));
/**
 * The budget being watched (a test's own, or the one an import makes), what it started at, and the work
 * counted before it. Right before each push (its reservation taken) and right after it (before anything
 * is given back), the budget must not be below zero (what is charged and reserved is within it) and the
 * work done against it, reported or not, must not pass what was taken from it. `checks` counts the pushes
 * checked; `violations` says which failed.
 */
const watch = vi.hoisted(() => ({
  budget: undefined as { remaining: number } | undefined, start: 0, workBefore: 0, checks: 0, violations: [] as string[]
}));
vi.mock("./embeddedPictures", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./embeddedPictures")>();
  return {
    ...actual,
    // The budget an import makes is watched from the moment it is made.
    embeddedPictureCheckBudget: () => {
      const made = actual.embeddedPictureCheckBudget();
      Object.assign(watch, { budget: made, start: made.remaining, workBefore: inflated.bytes + inflated.unreported });
      return made;
    }
  };
});
vi.mock("fflate", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fflate")>();
  class CountingInflate extends actual.Inflate {
    private handedOver = false;
    constructor(ondata?: FlateStreamHandler) {
      super((chunk, final) => {
        this.handedOver = true;
        inflated.bytes += chunk.length;
        ondata?.(chunk, final);
      });
    }
    override push(chunk: Uint8Array, final?: boolean): void {
      const written = () => Number((this as unknown as { s: { b: number } }).s.b);
      const before = written();
      this.handedOver = false;
      const check = (when: string) => {
        if (!watch.budget) return;
        watch.checks += 1;
        const taken = watch.start - watch.budget.remaining;
        const work = inflated.bytes + inflated.unreported - watch.workBefore;
        if (watch.budget.remaining < 0) watch.violations.push(`${when}: ${watch.budget.remaining} left`);
        if (work > taken) watch.violations.push(`${when}: ${work} bytes inflated, ${taken} taken from the budget`);
      };
      check("before a push");
      try {
        super.push(chunk, final);
      } catch (error) {
        if (!this.handedOver) inflated.unreported += written() - before;
        check("after a push that threw");
        throw error;
      }
      check("after a push");
    }
  }
  return { ...actual, Inflate: CountingInflate };
});

beforeEach(() => {
  inflated.bytes = 0;
  inflated.unreported = 0;
  Object.assign(watch, { budget: undefined, start: 0, workBefore: 0, checks: 0, violations: [] });
});

afterEach(() => {
  expect(watch.violations).toEqual([]);
});

/** Watches `budget` (see `watch`) from now on, and returns it. */
function watched<T extends { remaining: number }>(budget: T): T {
  Object.assign(watch, { budget, start: budget.remaining, workBefore: inflated.bytes + inflated.unreported });
  return budget;
}

const u32 = (value: number) => [value >>> 24 & 255, value >>> 16 & 255, value >>> 8 & 255, value & 255];

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A PNG of all-zero rows (filter byte 0, black pixels): `rows` is the size its image data inflates to. */
function zeroPng(width: number, height: number, colourType: number, channels: number): { bytes: Uint8Array; rows: number } {
  const rows = height * (1 + width * channels);
  const zlib = deflateSync(new Uint8Array(rows), { level: 9 });
  const bytes = concat([
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", [...u32(width), ...u32(height), 8, colourType, 0, 0, 0]),
    pngChunk("IDAT", zlib),
    pngChunk("IEND", [])
  ]);
  return { bytes, rows };
}

// 8192 × 8192 greyscale: within every per-picture limit, about 64 MiB of image data from about 65 KB of PNG.
const large = zeroPng(8192, 8192, 0, 1);
const LARGE_ROWS = 8192 * (1 + 8192);

/**
 * A binary CDX of one page holding an embedded object for each id, each with `png` as its PNG property
 * (0x0A70; a property of 64 KiB or more takes the long form, 0xFFFF and a 32-bit length).
 */
function cdxOfPictures(ids: readonly number[], picture: Uint8Array): Uint8Array {
  const u16 = (value: number) => [value & 255, value >>> 8 & 255];
  const le32 = (value: number) => [...u16(value), ...u16(value >>> 16)];
  const ascii = (text: string) => Array.from(text, character => character.charCodeAt(0));
  const property = (tag: number, bytes: Uint8Array | readonly number[]) =>
    concat([Uint8Array.from([...u16(tag), ...(bytes.length < 0xffff ? u16(bytes.length) : [255, 255, ...le32(bytes.length)])]), Uint8Array.from(bytes)]);
  const object = (tag: number, objectId: number, inner: Uint8Array[]) =>
    concat([Uint8Array.from([...u16(tag), ...le32(objectId)]), ...inner, Uint8Array.from([0, 0])]);
  const coord = (value: number) => le32(Math.round(value * 65536));
  // Binary rectangles are top/left/bottom/right: BoundingBox "0 0 20 10".
  const rectangle = (top: number, left: number, bottom: number, right: number) => property(0x0204, [top, left, bottom, right].flatMap(coord));
  const header = Uint8Array.from([...ascii("VjCD0100"), 4, 3, 2, 1, ...Array<number>(10).fill(0)]);
  const pictures = ids.map(id => object(0x8009, id, [rectangle(0, 0, 10, 20), property(0x0a70, picture)]));
  return concat([header, object(0x8000, 0, [object(0x8001, 1, [rectangle(0, 0, 612, 792), ...pictures])])]);
}

const fixture = JSON.parse(readFileSync(new URL("./testSupport/embeddedPictureRelease.json", import.meta.url), "utf8")) as ReleaseFixture;
/** Release's placeholder for an embedded object with BoundingBox "0 0 20 10" (source id 70 of a fixture case). */
const releaseTemplate = (() => {
  const entry = fixture.cases.find(item => item.name === "not shown: PNG cut short")!;
  const pages = JSON.parse(entry.result.pages!) as ChemDraftDocument["pages"];
  return pages[0]!.objects.find(object => object.compatibility?.originalId === "70") as UnknownCompatibilityObject;
})();
expect(releaseTemplate.raw).toMatchObject({ attributes: { BoundingBox: "0 0 20 10" } });

/** Release's placeholder for source id `id` holding `attribute`="`text`", at the placeholder id the import gave it. */
function releasePlaceholder(id: string, objectId: string, attribute: "PNG" | "JPEG", text: string): UnknownCompatibilityObject {
  return {
    ...releaseTemplate, id: objectId, compatibility: { ...releaseTemplate.compatibility!, originalId: id },
    raw: { name: "embeddedobject", children: [], attributes: { id, BoundingBox: "0 0 20 10", [attribute]: text } }
  };
}

const allObjects = (document: ChemDraftDocument) => document.pages.flatMap(page => page.objects);
const bySourceId = (document: ChemDraftDocument, id: string): DocumentObject => {
  const found = allObjects(document).find(object => object.compatibility?.originalId === id);
  expect(found, `object for source id ${id}`).toBeDefined();
  return found!;
};
const isPicture = (object: DocumentObject) => object.type === "graphic" && object.graphicKind === "image";
const budgetWarnings = (result: ChemDraftOpenResult) => result.warnings.filter(warning => warning.code === "cdxml.embedded_pictures_over_check_budget");
const overBudget = (format: string) =>
  `its ${format} data is kept but not shown because this document's pictures together are too large to check when opening it`;

describe("one budget bounds the work of checking a document's pictures when it is opened", () => {
  const count = 64;
  const ids = Array.from({ length: count }, (_, index) => String(100 + index));
  const text = hexUpper(large.bytes);
  const source = cdxml(...ids.map(id => embedded(id, `BoundingBox="0 0 20 10" PNG="${text}"`)));
  // The first three fit (3 × 64 MiB and a little); the fourth would pass 256 MiB.
  const fits = Math.floor(EMBEDDED_PICTURE_CHECK_BUDGET_BYTES / LARGE_ROWS);

  it("the large picture is one an ordinary per-picture check accepts", () => {
    expect(large.rows).toBe(LARGE_ROWS);
    expect(large.bytes.length).toBeLessThan(128 * 1024);
    expect(fits).toBe(3);
    expect(readEmbeddedPicture({ BoundingBox: "0 0 20 10", PNG: text })).toHaveProperty("picture");
    expect(inflated.bytes).toBe(LARGE_ROWS);
  });

  function expectBounded(result: ChemDraftOpenResult, format: "CDXML" | "CDX"): void {
    // Inflated no more than the budget in total: exactly the pictures that fit, each once.
    expect(inflated.bytes).toBeLessThanOrEqual(EMBEDDED_PICTURE_CHECK_BUDGET_BYTES);
    expect(inflated.bytes).toBe(fits * LARGE_ROWS);
    const document = result.document!;
    expect(document, JSON.stringify(result.warnings.slice(0, 3))).toBeDefined();
    ids.forEach((id, index) => {
      const object = bySourceId(document, id);
      if (index < fits) {
        expect(isPicture(object), `picture ${id} is shown`).toBe(true);
        return;
      }
      // Past the budget: exactly release's placeholder, its PNG text as the file held it.
      if (format === "CDXML") {
        expect(object).toEqual(releasePlaceholder(id, object.id, "PNG", text));
        return;
      }
      // The binary reader writes the PNG property as the same hex text, and keeps nothing else beside it.
      const placeholder = object as UnknownCompatibilityObject;
      expect(placeholder.type).toBe("unknown-compatibility-object");
      expect((placeholder.raw as { attributes: Record<string, string> }).attributes.PNG).toBe(text);
      expect(placeholder.compatibility?.unknown).toEqual({});
    });
    const skipped = count - fits;
    const perObject = result.warnings.filter(warning => warning.code === "cdxml.embedded_picture_not_shown");
    expect(perObject.map(warning => warning.message)).toEqual(ids.slice(fits).map(id =>
      `${format} embedded object ${id} is kept as a placeholder box: ${overBudget("PNG")}.`));
    expect(budgetWarnings(result).map(warning => warning.message)).toEqual([
      `${skipped} pictures are kept but not shown: together they are too large to check when opening this document.`
    ]);
  }

  it("CDXML: inflates no more than the budget, shows what fits, keeps the rest as release's placeholders and counts them", { timeout: 120_000 }, () => {
    expectBounded(openChemDraftPayload(source), "CDXML");
  });

  it("binary CDX: the same budget, the same outcome", { timeout: 120_000 }, () => {
    expectBounded(importCdx(cdxOfPictures(ids.map(Number), large.bytes)), "CDX");
  });

  it("the budget is per import: opening the document again checks the same pictures again", { timeout: 120_000 }, () => {
    expectBounded(openChemDraftPayload(source), "CDXML");
    inflated.bytes = 0;
    expectBounded(openChemDraftPayload(source), "CDXML");
  });

  it("a JPEG shares the budget: one whose declared pixels pass what is left is kept, a small one after it is shown", { timeout: 120_000 }, () => {
    const [height, width] = [3000, 8000];
    const big = jpegOf(JFIF, DQT, segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]), DHT, SOS, SCAN);
    const small = jpeg();
    const document = openChemDraftPayload(cdxml(
      ...ids.slice(0, fits).map(id => embedded(id, `BoundingBox="0 0 20 10" PNG="${text}"`)),
      embedded("200", `BoundingBox="0 0 20 10" JPEG="${hexUpper(big)}"`),
      embedded("201", `BoundingBox="0 0 20 10" JPEG="${hexUpper(small)}"`)
    ));
    const object = bySourceId(document.document!, "200");
    expect(object).toEqual(releasePlaceholder("200", object.id, "JPEG", hexUpper(big)));
    expect(isPicture(bySourceId(document.document!, "201"))).toBe(true);
    expect(budgetWarnings(document).map(warning => warning.message)).toEqual([
      "1 picture is kept but not shown: together with this document's other pictures, it is too large to check when opening this document."
    ]);
  });
});

describe("ordinary figures never reach the budget", () => {
  it("a 4000 × 3000 RGB PNG, a 17 MiB PNG and a JPEG in one document are all shown, with no budget warning", { timeout: 120_000 }, () => {
    const photo = zeroPng(4000, 3000, 2, 3);
    const seventeen = png({ width: 2, height: 1, filler: 17 * 1024 * 1024 - png().length - 12 });
    const result = openChemDraftPayload(cdxml(
      embedded("80", `BoundingBox="0 0 20 10" PNG="${hexUpper(photo.bytes)}"`),
      embedded("81", `BoundingBox="0 0 20 10" PNG="${hexUpper(seventeen)}"`),
      embedded("82", `BoundingBox="0 0 20 10" JPEG="${hexUpper(jpeg())}"`)
    ));
    for (const id of ["80", "81", "82"]) expect(isPicture(bySourceId(result.document!, id)), `picture ${id}`).toBe(true);
    expect(budgetWarnings(result)).toEqual([]);
    expect(inflated.bytes).toBe(photo.rows + 7);
  });
});

describe("each picture's share of the budget", () => {
  const budget = (remaining: number): EmbeddedPictureCheckBudget => watched({ remaining, skipped: 0 });
  const read = (attributes: Record<string, string>, of: EmbeddedPictureCheckBudget) => readEmbeddedPicture({ BoundingBox: "0 0 20 10", ...attributes }, of);
  /** The length of the slice holding byte `end - 1` of `length` bytes of data handed to the inflater. */
  const sliceEnding = (end: number, length: number) => {
    const first = Math.floor((end - 1) / INFLATE_SLICE_BYTES) * INFLATE_SLICE_BYTES;
    return Math.min(INFLATE_SLICE_BYTES, length - first);
  };

  it("starts at 256 MiB for each import", () => {
    expect(EMBEDDED_PICTURE_CHECK_BUDGET_BYTES).toBe(256 * 1024 * 1024);
    expect(embeddedPictureCheckBudget()).toEqual({ remaining: EMBEDDED_PICTURE_CHECK_BUDGET_BYTES, skipped: 0 });
  });

  it("each push reserves one slice at the most any deflate data expands, and the one stored block a slice can complete", () => {
    expect(INFLATE_SLICE_BYTES).toBe(1024);
    expect(MAX_DEFLATE_EXPANSION).toBe(1044);
    expect(sliceReservation(8)).toBe(8 * 1044 + 65_535);
    expect(MAX_INFLATE_OVERSHOOT_BYTES).toBe(sliceReservation(INFLATE_SLICE_BYTES));
    expect(MAX_INFLATE_OVERSHOOT_BYTES).toBe(1024 * 1044 + 65_535);
  });

  it("a PNG takes the size its IHDR gives its image data; with less left, nothing is inflated", () => {
    // 2 × 1 RGB: one row of a filter byte and 6 bytes.
    const enough = budget(1_000_000);
    expect(read({ PNG: hexUpper(png()) }, enough)).toHaveProperty("picture");
    expect(enough).toEqual({ remaining: 1_000_000 - 7, skipped: 0 });
    expect(inflated.bytes).toBe(7);
    expect(watch.checks).toBeGreaterThan(0);
    inflated.bytes = 0;
    const short = budget(6);
    expect(read({ PNG: hexUpper(png()) }, short)).toEqual({ reason: overBudget("PNG") });
    expect(short).toEqual({ remaining: 6, skipped: 1 });
    expect(inflated.bytes).toBe(0);
  });

  it("a PNG that fails its checks is still charged; one the picture limits refuse is not, and keeps its reason", () => {
    const damaged = budget(1_000_000);
    const adler = png({ damage: zlib => { const copy = Uint8Array.from(zlib); copy[copy.length - 1] ^= 1; return copy; } });
    expect(read({ PNG: hexUpper(adler) }, damaged)).toEqual({ reason: "its PNG data cannot be shown (its image data is damaged (its Adler-32 checksum does not match))" });
    expect(damaged).toEqual({ remaining: 1_000_000 - 7, skipped: 0 });
    inflated.bytes = 0;
    const wide = concat([png().subarray(0, 8), pngChunk("IHDR", [...u32(20_000), ...u32(1), 8, 2, 0, 0, 0]), png().subarray(33)]);
    const limited = budget(100);
    expect(read({ PNG: hexUpper(wide) }, limited)).toEqual({ reason: "its PNG data cannot be shown (it is 20000 x 1 pixels; the limit is 16384 pixels on a side)" });
    expect(limited).toEqual({ remaining: 100, skipped: 0 });
    expect(inflated.bytes).toBe(0);
  });

  it("a PNG whose data inflates to more than its header gives, within the surplus, is charged what it inflated", () => {
    // IHDR gives one row (7 bytes); the data holds ten, within the surplus a PNG is otherwise allowed.
    const surplus = png({ width: 2, height: 10, ihdrHeight: 1 });
    const of = budget(1_000_000);
    expect(read({ PNG: hexUpper(surplus) }, of)).toHaveProperty("picture");
    expect(inflated.bytes).toBe(70);
    expect(of).toEqual({ remaining: 1_000_000 - 70, skipped: 0 });
  });

  describe("a picture near the end of the budget whose next reservation does not fit stays a placeholder", () => {
    it("a small PNG: its one slice's reservation does not fit, so nothing is inflated, and it is charged its header's size", () => {
      // Room for its 7 bytes, but not for what its one slice could inflate to.
      const of = budget(1000);
      expect(read({ PNG: hexUpper(png()) }, of)).toEqual({ reason: overBudget("PNG") });
      expect(inflated.bytes).toBe(0);
      expect(of).toEqual({ remaining: 1000 - 7, skipped: 1 });
    });

    it("a large PNG: inflating stops before the first slice whose reservation does not fit", () => {
      // Room for its 64 MiB and a little, but not for its 64 MiB and one whole slice's reservation.
      const of = budget(LARGE_ROWS + 1000);
      expect(read({ PNG: hexUpper(large.bytes) }, of)).toEqual({ reason: overBudget("PNG") });
      expect(inflated.bytes).toBeGreaterThan(0);
      expect(inflated.bytes).toBeLessThan(LARGE_ROWS);
      expect(of).toEqual({ remaining: 1000, skipped: 1 });
    });

    it("the same PNG is shown with room for one more slice's reservation", () => {
      const of = budget(LARGE_ROWS + MAX_INFLATE_OVERSHOOT_BYTES);
      expect(read({ PNG: hexUpper(large.bytes) }, of)).toHaveProperty("picture");
      expect(inflated.bytes).toBe(LARGE_ROWS);
      expect(of).toEqual({ remaining: MAX_INFLATE_OVERSHOOT_BYTES, skipped: 0 });
    });
  });

  /**
   * A PNG whose IHDR gives one 2-pixel RGB row (7 bytes) and whose image data is `zlib`, in one IDAT or in
   * IDATs of as few bytes as keep their number within `MAX_PNG_IDAT_CHUNKS` (one byte each when that fits).
   */
  const oneRowPngs = (zlib: Uint8Array): Array<[string, Uint8Array]> => {
    const header = [...u32(2), ...u32(1), 8, 2, 0, 0, 0];
    const start = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", header)];
    const size = Math.max(1, Math.ceil(zlib.length / MAX_PNG_IDAT_CHUNKS));
    const small = Array.from({ length: Math.ceil(zlib.length / size) }, (_, index) => pngChunk("IDAT", zlib.subarray(index * size, (index + 1) * size)));
    return [
      ["one IDAT", concat([...start, pngChunk("IDAT", zlib), pngChunk("IEND", [])])],
      [`${size}-byte IDATs`, concat([...start, ...small, pngChunk("IEND", [])])]
    ];
  };

  it("a worst-case stream (long runs of zeros) never takes more than is left, and passes its own size by at most one slice's output", () => {
    // 64 MiB of zeros compressed about a thousand to one, near DEFLATE's most: about 64 KB of data.
    const zlib = deflateSync(new Uint8Array(64 * 1024 * 1024), { level: 9 });
    expect(64 * 1024 * 1024 / zlib.length).toBeGreaterThan(1000);
    for (const [name, bytes] of oneRowPngs(zlib)) {
      for (const remaining of [20, 1000, 100_000, 2_000_000, EMBEDDED_PICTURE_CHECK_BUDGET_BYTES]) {
        inflated.bytes = 0;
        const of = budget(remaining);
        const result = read({ PNG: hexUpper(bytes) }, of);
        expect(of.remaining, `${name}, ${remaining} left`).toBeGreaterThanOrEqual(0);
        expect(inflated.bytes, `${name}, ${remaining} left`).toBeLessThanOrEqual(remaining - of.remaining);
        if (remaining < MAX_INFLATE_OVERSHOOT_BYTES) {
          // Not even the first slice's reservation fits: nothing is inflated.
          expect(result).toEqual({ reason: overBudget("PNG") });
          expect(inflated.bytes).toBe(0);
          expect(of.remaining).toBe(remaining - 7);
          continue;
        }
        expect(result).toEqual({ reason: "its PNG data cannot be shown (its image data inflates to more than the 7 bytes its header gives)" });
        // The first slice passes its own allowance (its 7 bytes and the surplus) by at most one slice's output,
        // and inflating it threw, so the whole reservation is kept.
        expect(inflated.bytes - (7 + PNG_SURPLUS_IMAGE_DATA_BYTES)).toBeGreaterThan(0);
        expect(inflated.bytes - (7 + PNG_SURPLUS_IMAGE_DATA_BYTES)).toBeLessThanOrEqual(INFLATE_SLICE_BYTES * MAX_DEFLATE_EXPANSION);
        expect(of.remaining, `${name}, ${remaining} left`).toBe(remaining - MAX_INFLATE_OVERSHOOT_BYTES);
      }
    }
  });

  it("stored blocks, each written whole once it is all in, never take more than is left", () => {
    // 256 KiB of zeros, uncompressed: stored blocks of 65,535 bytes.
    const zlib = deflateSync(new Uint8Array(256 * 1024), { level: 0 });
    for (const [name, bytes] of oneRowPngs(zlib)) {
      for (const remaining of [20, 70_000, 2_000_000, EMBEDDED_PICTURE_CHECK_BUDGET_BYTES]) {
        inflated.bytes = 0;
        const of = budget(remaining);
        read({ PNG: hexUpper(bytes) }, of);
        expect(of.remaining, `${name}, ${remaining} left`).toBeGreaterThanOrEqual(0);
        expect(inflated.bytes, `${name}, ${remaining} left`).toBeLessThanOrEqual(remaining - of.remaining);
        // Inflated past its 7 bytes and the surplus whenever the first slice's reservation fits.
        if (remaining >= MAX_INFLATE_OVERSHOOT_BYTES) expect(inflated.bytes, `${name}, ${remaining} left`).toBeGreaterThan(7 + PNG_SURPLUS_IMAGE_DATA_BYTES);
        else expect(inflated.bytes, `${name}, ${remaining} left`).toBe(0);
      }
    }
  });

  describe("a PNG whose inflating fails part way keeps its whole reservation", () => {
    // IHDR gives one 2-pixel RGB row (7 bytes); the data starts with a stored block of about 64 KiB of
    // zeros whose NLEN is wrong. fflate copies the block before its NLEN is checked, so that copy is never
    // handed over.
    const zlib = Uint8Array.from(deflateSync(new Uint8Array(65_535), { level: 0 }));
    expect(zlib[2]! & 6, "a stored block").toBe(0);
    const block = zlib[3]! | (zlib[4]! << 8);
    expect(block).toBeGreaterThan(65_000);
    zlib[5] ^= 1;
    const header = [...u32(2), ...u32(1), 8, 2, 0, 0, 0];
    const badNlen = concat([
      Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", header), pngChunk("IDAT", zlib), pngChunk("IEND", [])
    ]);
    const nlenReason = "its PNG data cannot be shown (its image data is damaged (its deflate data has a stored block's length and its check (NLEN) do not match))";
    // Everything after the 2-byte zlib header goes to the inflater, the Adler-32 too. The block's data
    // follows its 1-byte block header and 4 bytes of LEN and NLEN; the slice holding its last byte completes it.
    const kept = sliceReservation(sliceEnding(5 + block, zlib.length - 2));

    it("a stored block with a wrong NLEN is refused, and keeps the reservation of the slice that completed it", () => {
      const of = budget(10_000_000);
      expect(read({ PNG: hexUpper(badNlen) }, of)).toEqual({ reason: nlenReason });
      // The block was written but never handed over: work the reservation already paid for.
      expect(inflated.bytes).toBe(0);
      expect(inflated.unreported).toBe(block);
      expect(block).toBeLessThanOrEqual(kept);
      expect(of).toEqual({ remaining: 10_000_000 - kept, skipped: 0 });
    });

    it("with less left than one slice's reservation, nothing is inflated", () => {
      const of = budget(100);
      expect(read({ PNG: hexUpper(badNlen) }, of)).toEqual({ reason: overBudget("PNG") });
      expect(inflated.bytes + inflated.unreported).toBe(0);
      expect(of).toEqual({ remaining: 93, skipped: 1 });
    });

    it("many in one budget never take more than it holds", () => {
      // Room for the whole-slice reservations of four such pictures and a little; forty are read against
      // the one budget, as an import does.
      const total = MAX_INFLATE_OVERSHOOT_BYTES + 3 * kept + 100;
      const of = budget(total);
      const results = Array.from({ length: 40 }, () => read({ PNG: hexUpper(badNlen) }, of));
      expect(results.slice(0, 4)).toEqual(Array(4).fill({ reason: nlenReason }));
      expect(results.slice(4)).toEqual(Array(36).fill({ reason: overBudget("PNG") }));
      // Each of the rest is charged its 7 bytes while 7 are left, without inflating anything.
      expect(total - 4 * kept).toBeLessThan(36 * 7);
      expect(of).toEqual({ remaining: (total - 4 * kept) % 7, skipped: 36 });
      expect(inflated.bytes + inflated.unreported).toBe(4 * block);
      expect(4 * block).toBeLessThanOrEqual(total - of.remaining);
      expect(watch.checks).toBeGreaterThan(0);
    });

    it("in a document the pictures stay release's placeholders with their reason, and opening it does not throw", () => {
      const text = hexUpper(badNlen);
      const result = openChemDraftPayload(cdxml(...["90", "91", "92"].map(id => embedded(id, `BoundingBox="0 0 20 10" PNG="${text}"`))));
      for (const id of ["90", "91", "92"]) {
        const object = bySourceId(result.document!, id);
        expect(object).toEqual(releasePlaceholder(id, object.id, "PNG", text));
      }
      expect(result.warnings.filter(warning => warning.code === "cdxml.embedded_picture_not_shown").map(warning => warning.message))
        .toEqual(["90", "91", "92"].map(id => `CDXML embedded object ${id} is kept as a placeholder box: ${nlenReason}.`));
      expect(budgetWarnings(result)).toEqual([]);
    });

    it("a document of hundreds of damaged pictures stays within 256 MiB, and its pictures stay placeholders", { timeout: 120_000 }, () => {
      // Three kinds, each refused part way through inflating: the first slice of a stream of zeros, which
      // passes its 7 bytes and the surplus (about 1 MiB written and handed over before the throw); the
      // stored block with a wrong NLEN (written, never handed over); and a row with filter byte 5.
      const zeros = deflateSync(new Uint8Array(64 * 1024 * 1024), { level: 9 }).subarray(0, 2 * INFLATE_SLICE_BYTES);
      const [, oversize] = oneRowPngs(Uint8Array.from(zeros))[0]!;
      const badFilter = png({ damage: () => deflateSync(Uint8Array.from([5, 0, 0, 0, 0, 0, 0])) });
      const kinds = [oversize, badNlen, badFilter].map(hexUpper);
      const ids = Array.from({ length: 700 }, (_, index) => String(1000 + index));
      const result = openChemDraftPayload(cdxml(...ids.map((id, index) => embedded(id, `BoundingBox="0 0 20 10" PNG="${kinds[index % 3]!}"`))));
      expect(result.document, JSON.stringify(result.warnings.slice(0, 3))).toBeDefined();
      expect(watch.budget).toBeDefined();
      expect(watch.budget!.remaining).toBeGreaterThanOrEqual(0);
      // Each oversize picture keeps a whole slice's reservation (about 1.1 MiB): the budget runs out part way.
      expect(inflated.bytes + inflated.unreported).toBeGreaterThan(100 * 1024 * 1024);
      expect(inflated.bytes + inflated.unreported).toBeLessThanOrEqual(EMBEDDED_PICTURE_CHECK_BUDGET_BYTES);
      expect(watch.checks).toBeGreaterThan(700);
      for (const id of ids) expect(isPicture(bySourceId(result.document!, id)), `picture ${id}`).toBe(false);
      expect(budgetWarnings(result)).toHaveLength(1);
    });
  });

  it("a JPEG takes width × height × components, before its other checks, whether it then passes or not", () => {
    // jpeg(): 3 × 2 pixels, 3 components.
    const enough = budget(18);
    expect(read({ JPEG: hexUpper(jpeg()) }, enough)).toHaveProperty("picture");
    expect(enough).toEqual({ remaining: 0, skipped: 0 });
    const short = budget(17);
    expect(read({ JPEG: hexUpper(jpeg()) }, short)).toEqual({ reason: overBudget("JPEG") });
    expect(short).toEqual({ remaining: 17, skipped: 1 });
    const noTables = budget(100);
    const result = read({ JPEG: hexUpper(jpegOf(JFIF, segment(0xc0, [8, 0, 2, 0, 3, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]), DHT, SOS, SCAN)) }, noTables);
    expect(result).toEqual({ reason: "its JPEG data cannot be shown (it has no quantization table (DQT))" });
    expect(noTables).toEqual({ remaining: 82, skipped: 0 });
  });

  it("malformed data stays a placeholder reason, never a throw, whatever is left", () => {
    for (const remaining of [0, 1, EMBEDDED_PICTURE_CHECK_BUDGET_BYTES]) {
      const cases: Array<Record<string, string>> = [{ PNG: "89504E47" }, { JPEG: "FFD8FFD9" }, { PNG: hexUpper(png()).slice(0, 80) }];
      for (const attributes of cases) {
        expect(() => read(attributes, budget(remaining))).not.toThrow();
        expect(read(attributes, budget(remaining))).toHaveProperty("reason");
      }
    }
  });
});
