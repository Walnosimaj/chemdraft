// Offline only. Reads one font file, Liberation Sans Regular 2.1.5 (SIL Open Font License 1.1), and the Core14 Helvetica AFM boxes already in this
// repository, and emits numbers, never font outlines or binaries. It looks up no system font and runs on any OS.
// Usage: node packages/layout-engine/scripts/generate-label-glyph-ink.mjs <path to LiberationSans-Regular.ttf>
//
// For each label character (A-Z, a-z, 0-9, "+", "-") of the regular upright sans-serif label stack it writes the
// glyph's ink box, in em from its pen position and baseline (y up), and a radius for each corner of that box: the
// largest quarter circle the corner can be rounded by with every point of the glyph's outline still inside. The
// box is the union of Liberation Sans Regular's outline extents and the Core14 Helvetica AFM box (the
// transcription in `src/atomLabelInk.fixture.ts`), rounded outward to 0.001 em; each radius is rounded down to
// 0.001 em. Liberation Sans is metric-compatible with Arial and Helvetica (the same advance widths). It also writes
// Liberation Sans's own ink box for each label character (no AFM merged), rounded to 0.0001 em: what a charge sign
// is placed by (`atomLabelChargeSignRaiseEm`).
//
// The font is pinned by SHA-256 and name-table version: any other file is refused, so the table is reproducible from exactly one source.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const labelCharacters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-";

/** The one font this table is read from: Liberation Sans Regular 2.1.5, under the SIL Open Font License 1.1. */
const sourceFont = {
  sha256: "76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8",
  postScriptName: "LiberationSans",
  version: "Version 2.1.5",
  distribution: "LiberationSans-Regular.ttf, Liberation Fonts 2.1.5",
  licence: "SIL Open Font License, Version 1.1"
};

/** The faces of a TrueType font or collection, each with its PostScript names and a glyph outline reader. */
function readFaces(path) {
  const data = readFileSync(path);
  const offsets = data.toString("ascii", 0, 4) === "ttcf"
    ? Array.from({ length: data.readUInt32BE(8) }, (_, i) => data.readUInt32BE(12 + i * 4)) : [0];
  return offsets.map((offset) => {
    const tables = {};
    for (let i = 0; i < data.readUInt16BE(offset + 4); i++) {
      const record = offset + 12 + i * 16;
      tables[data.toString("ascii", record, record + 4)] = data.readUInt32BE(record + 8);
    }
    const units = data.readUInt16BE(tables.head + 18);
    const longLoca = data.readInt16BE(tables.head + 50) === 1;
    const loca = (glyph) => longLoca ? data.readUInt32BE(tables.loca + glyph * 4) : data.readUInt16BE(tables.loca + glyph * 2) * 2;
    const names = [];
    for (let i = 0; i < data.readUInt16BE(tables.name + 2); i++) {
      const record = tables.name + 6 + i * 12;
      if (data.readUInt16BE(record + 6) !== 6) continue;
      const start = tables.name + data.readUInt16BE(tables.name + 4) + data.readUInt16BE(record + 10);
      const bytes = data.subarray(start, start + data.readUInt16BE(record + 8));
      names.push([0, 3].includes(data.readUInt16BE(record))
        ? Array.from({ length: bytes.length / 2 }, (_, j) => String.fromCharCode(bytes.readUInt16BE(j * 2))).join("")
        : bytes.toString("ascii"));
    }
    let cmap;
    for (let i = 0; i < data.readUInt16BE(tables.cmap + 2); i++) {
      const record = tables.cmap + 4 + i * 8;
      const subtable = tables.cmap + data.readUInt32BE(record + 4);
      if ([0, 3].includes(data.readUInt16BE(record)) && data.readUInt16BE(subtable) === 4) cmap = subtable;
    }
    if (cmap === undefined) throw new Error(`No Unicode format-4 cmap in ${path}`);
    const glyphIndex = (codePoint) => {
      const segments = data.readUInt16BE(cmap + 6) / 2;
      const ends = cmap + 14, starts = ends + 2 * segments + 2;
      const deltas = starts + 2 * segments, ranges = deltas + 2 * segments;
      for (let i = 0; i < segments; i++) {
        if (codePoint > data.readUInt16BE(ends + i * 2)) continue;
        if (codePoint < data.readUInt16BE(starts + i * 2)) return undefined;
        const range = data.readUInt16BE(ranges + i * 2);
        let glyph = range ? data.readUInt16BE(ranges + i * 2 + range + 2 * (codePoint - data.readUInt16BE(starts + i * 2))) : codePoint;
        if (range && glyph === 0) return undefined;
        glyph = (glyph + data.readInt16BE(deltas + i * 2)) & 65535;
        return glyph === 0 ? undefined : glyph;
      }
      return undefined;
    };
    /** A glyph's contours as points on its outline, in em (y up): quadratic curves flattened finely. */
    const outline = (glyph, dx = 0, dy = 0) => {
      const start = tables.glyf + loca(glyph);
      if (start === tables.glyf + loca(glyph + 1)) return [];
      const contours = data.readInt16BE(start);
      if (contours < 0) {
        const points = [];
        let cursor = start + 10;
        for (;;) {
          const flags = data.readUInt16BE(cursor), component = data.readUInt16BE(cursor + 2);
          cursor += 4;
          const words = (flags & 1) !== 0;
          const x = words ? data.readInt16BE(cursor) : data.readInt8(cursor);
          const y = words ? data.readInt16BE(cursor + 2) : data.readInt8(cursor + 1);
          cursor += words ? 4 : 2;
          if (flags & 0xc8) throw new Error("Scaled composite glyphs are not read");
          points.push(...outline(component, dx + x, dy + y));
          if (!(flags & 0x20)) break;
        }
        return points;
      }
      let cursor = start + 10;
      const ends = Array.from({ length: contours }, (_, i) => data.readUInt16BE(cursor + i * 2));
      cursor += contours * 2;
      cursor += 2 + data.readUInt16BE(cursor);
      const count = ends[contours - 1] + 1;
      const flags = [];
      while (flags.length < count) {
        const flag = data.readUInt8(cursor++);
        flags.push(flag);
        if (flag & 8) for (let repeat = data.readUInt8(cursor++); repeat > 0; repeat--) flags.push(flag);
      }
      const coordinates = (short, same) => {
        let value = 0;
        return flags.map((flag) => {
          if (flag & short) { const delta = data.readUInt8(cursor++); value += flag & same ? delta : -delta; }
          else if (!(flag & same)) { value += data.readInt16BE(cursor); cursor += 2; }
          return value;
        });
      };
      const xs = coordinates(2, 16), ys = coordinates(4, 32);
      const points = [];
      let first = 0;
      for (const end of ends) {
        const contour = [];
        for (let i = first; i <= end; i++) contour.push({ x: xs[i] + dx, y: ys[i] + dy, on: (flags[i] & 1) !== 0 });
        first = end + 1;
        // Every on-curve point, and each quadratic segment sampled 64 times (its implied on-curve midpoints included).
        for (let i = 0; i < contour.length; i++) {
          const point = contour[i];
          if (point.on) { points.push(point); continue; }
          const previous = contour[(i - 1 + contour.length) % contour.length];
          const next = contour[(i + 1) % contour.length];
          const from = previous.on ? previous : { x: (previous.x + point.x) / 2, y: (previous.y + point.y) / 2 };
          const to = next.on ? next : { x: (next.x + point.x) / 2, y: (next.y + point.y) / 2 };
          for (let step = 0; step <= 64; step++) {
            const t = step / 64;
            points.push({
              x: (1 - t) ** 2 * from.x + 2 * (1 - t) * t * point.x + t * t * to.x,
              y: (1 - t) ** 2 * from.y + 2 * (1 - t) * t * point.y + t * t * to.y
            });
          }
        }
      }
      return points;
    };
    /** A name-table string by name ID (Windows Unicode, else Macintosh Roman), or undefined. */
    const nameString = (nameId) => {
      let found;
      for (let i = 0; i < data.readUInt16BE(tables.name + 2); i++) {
        const record = tables.name + 6 + i * 12;
        if (data.readUInt16BE(record + 6) !== nameId) continue;
        const platform = data.readUInt16BE(record);
        const start = tables.name + data.readUInt16BE(tables.name + 4) + data.readUInt16BE(record + 10);
        const bytes = data.subarray(start, start + data.readUInt16BE(record + 8));
        const text = [0, 3].includes(platform)
          ? Array.from({ length: bytes.length / 2 }, (_, j) => String.fromCharCode(bytes.readUInt16BE(j * 2))).join("")
          : bytes.toString("latin1");
        if (found === undefined || platform === 3) found = text;
      }
      return found;
    };
    return { names, nameString, points: (codePoint) => {
      const glyph = glyphIndex(codePoint);
      return glyph === undefined ? undefined : outline(glyph).map(({ x, y }) => ({ x: x / units, y: y / units }));
    } };
  });
}

/** Core14 Helvetica's AFM boxes as `src/atomLabelInk.fixture.ts` transcribes them: llx, lly, urx, ury in em. */
function core14HelveticaBoxes() {
  const source = readFileSync(new URL("../src/atomLabelInk.fixture.ts", import.meta.url), "utf8");
  const block = source.match(/\n {2}helvetica: \[([\s\S]*?)\n {2}\],/)?.[1];
  if (!block) throw new Error("No Helvetica AFM block in atomLabelInk.fixture.ts");
  const entries = [...block.matchAll(/"([^"]*)"/g)].flatMap((match) => match[1].trim().split(" "));
  return new Map(entries.map((entry) => {
    const split = entry.indexOf(":");
    const [, llx, lly, urx, ury] = entry.slice(split + 1).split(",").map(Number);
    return [entry.slice(0, split), [llx / 1000, lly / 1000, urx / 1000, ury / 1000]];
  }));
}

/** The largest radius (em) a box corner can be rounded by with every point still inside: `corner` is the corner,
 * `inward` the unit signs pointing into the box from it, `limit` the most it may take. */
function cornerRadius(points, corner, inward, limit) {
  const holds = (radius) => points.every(({ x, y }) => {
    const centre = { x: corner.x + inward.x * radius, y: corner.y + inward.y * radius };
    const inCorner = (x - centre.x) * inward.x < 0 && (y - centre.y) * inward.y < 0;
    return !inCorner || Math.hypot(x - centre.x, y - centre.y) <= radius;
  });
  let low = 0, high = limit;
  if (holds(high)) return high;
  for (let step = 0; step < 50; step++) {
    const middle = (low + high) / 2;
    if (holds(middle)) low = middle; else high = middle;
  }
  return low;
}

function generateLabelGlyphInk(fontPath) {
  if (!fontPath) throw new Error("Supply the path of LiberationSans-Regular.ttf (see README.md, Label glyph ink)");
  const bytes = readFileSync(fontPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== sourceFont.sha256) throw new Error(`${fontPath} is not the pinned Liberation Sans Regular (SHA-256 ${sha256})`);
  const faces = readFaces(fontPath);
  if (faces.length !== 1 || !faces[0].names.includes(sourceFont.postScriptName)) {
    throw new Error(`Expected one ${sourceFont.postScriptName} face in ${fontPath}`);
  }
  const [face] = faces;
  const version = face.nameString(5)?.trim();
  const nameCopyright = face.nameString(0)?.replace(/\s+/g, " ").trim();
  const nameLicence = face.nameString(13)?.trim();
  if (version !== sourceFont.version) throw new Error(`${fontPath}'s name table reads ${version}, not ${sourceFont.version}`);
  if (!nameCopyright) throw new Error(`No copyright in ${fontPath}'s name table`);
  if (!nameLicence?.includes("SIL Open Font License, Version 1.1")) {
    throw new Error(`${fontPath}'s name table does not state the SIL Open Font License 1.1 (${nameLicence})`);
  }
  const core14 = core14HelveticaBoxes();
  const floorEm = (value) => Math.floor(value * 1000 + 1e-9) / 1000;
  const ceilEm = (value) => Math.ceil(value * 1000 - 1e-9) / 1000;
  const roundFine = (value) => Math.round(value * 10000) / 10000 + 0;
  const table = {};
  const fontInk = {};
  for (const character of labelCharacters) {
    const points = face.points(character.codePointAt(0));
    if (!points?.length) throw new Error(`No outline for ${JSON.stringify(character)}`);
    const afm = core14.get(character);
    if (!afm) throw new Error(`No Core14 AFM box for ${JSON.stringify(character)}`);
    const xs = points.map(({ x }) => x);
    const ys = points.map(({ y }) => y);
    fontInk[character] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(roundFine);
    const left = floorEm(Math.min(afm[0], ...xs));
    const bottom = floorEm(Math.min(afm[1], ...ys));
    const right = ceilEm(Math.max(afm[2], ...xs));
    const top = ceilEm(Math.max(afm[3], ...ys));
    const limit = Math.min(right - left, top - bottom) / 2;
    // Top-left, top-right, bottom-right, bottom-left; a hair (0.0005 em) off each for the sampling.
    const radii = [
      [{ x: left, y: top }, { x: 1, y: -1 }], [{ x: right, y: top }, { x: -1, y: -1 }],
      [{ x: right, y: bottom }, { x: -1, y: 1 }], [{ x: left, y: bottom }, { x: 1, y: 1 }]
    ].map(([corner, inward]) => floorEm(Math.max(0, cornerRadius(points, corner, inward, limit) - 0.0005)));
    table[character] = [left, bottom, right, top, ...radii];
  }
  // The Core14 boxes are Adobe's: carry its notices and permission paragraph as textMetrics.generated.ts does.
  const notice = readFileSync(new URL("../src/textMetrics.generated.ts", import.meta.url), "utf8").match(/^\/\*\n([\s\S]*?)\n\nModified:/)?.[1];
  if (!notice) throw new Error("No Adobe notice in textMetrics.generated.ts");
  const output = `/*\n${notice}\n\nModified: reduced to the ink boxes of the label characters of Helvetica's AFM, each merged with the\n`
    + "outline extents of Liberation Sans Regular and given corner radii read from its outlines, by\n"
    + "scripts/generate-label-glyph-ink.mjs. No AFM files, font files or font outlines are included; numbers only.\n"
    + "Sources and scope: README.md (Label glyph ink). Generated file; do not edit.\n\n"
    + "Liberation Sans Regular, the one font read:\n"
    + `  File: ${sourceFont.distribution}\n`
    + `  SHA-256: ${sha256}\n`
    + `  Name-table version: ${version}\n`
    + `  Name-table copyright: ${nameCopyright}\n`
    + `  Name-table licence description: ${nameLicence}\n`
    + `  Licence: ${sourceFont.licence}\n`
    + "*/\n\n"
    + "// Regular upright sans-serif label glyphs: [left, bottom, right, top] ink in em from the pen position and\n"
    + "// baseline (y up), then the radius each corner of that box may be rounded by (top-left, top-right,\n"
    + "// bottom-right, bottom-left), the rounded box holding Liberation Sans's ink and the Core14 AFM box.\n\n"
    + "export const sansSerifLabelGlyphInk: Readonly<Record<string, readonly [number, number, number, number, number, number, number, number]>> = {\n"
    + Object.entries(table).map(([character, values]) => `  ${JSON.stringify(character)}: [${values.join(", ")}]`).join(",\n")
    + "\n};\n\n"
    + "// Liberation Sans Regular's own ink for each label character, [left, bottom, right, top] in em (y up), no AFM\n"
    + "// box merged: where the drawn glyph's ink is, for placing one glyph by another's (a charge sign by its letter).\n\n"
    + "export const sansSerifLabelFontInk: Readonly<Record<string, readonly [number, number, number, number]>> = {\n"
    + Object.entries(fontInk).map(([character, values]) => `  ${JSON.stringify(character)}: [${values.join(", ")}]`).join(",\n")
    + "\n};\n";
  writeFileSync(new URL("../src/labelGlyphInk.generated.ts", import.meta.url), output);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateLabelGlyphInk(process.argv[2]);
}
