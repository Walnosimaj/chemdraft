import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportDocumentToCdxml, openChemDraftPayload } from "@chemdraft/cdx-compat";
import { runCli } from "../cli";
import type { CliIo } from "../output";

// A picture embedded in a CDXML file, opened and saved as a ChemDraft file, is drawn by render-document
// (which the MCP render_document tool runs) from its own picture data, as the canvas draws it.

// A real 2 x 1 RGB PNG (every CRC and its zlib stream correct: the importer inflates and checks it).
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR42mP4zwAE/wEHAAH/PX2MSQAAAABJRU5ErkJggg==";

const segment = (marker: number, payload: readonly number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
/** A structurally complete 3 x 2 baseline JPEG (render-document embeds it; it does not decode it). */
const JPEG = Buffer.from([0xff, 0xd8,
  ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 0x48, 0, 0x48, 0, 0]),
  ...segment(0xdb, [0x00, ...Array.from({ length: 64 }, () => 1)]),
  ...segment(0xc0, [8, 0, 2, 0, 3, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
  // A DC and an AC Huffman table: the importer checks the tables each scan reads are there.
  ...segment(0xc4, [0x00, 0, 1, ...Array.from({ length: 14 }, () => 0), 0, 0x10, 0, 1, ...Array.from({ length: 14 }, () => 0), 0]),
  ...segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 0x3f, 0]),
  0x12, 0x34, 0x56, 0x78, 0xff, 0xd9]);

let directory: string;
beforeAll(async () => { directory = await mkdtemp(join(tmpdir(), "chemdraft-render-embedded-")); });
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

async function run(args: string[]) {
  const stdout: string[] = [], stderr: string[] = [];
  const io: CliIo = { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) };
  const code = await runCli(args, io);
  return { code, stderr };
}

/** The CDXML with one embedded object, opened as the desktop opens it and saved as a ChemDraft file. */
async function savedPicture(name: string, property: string): Promise<string> {
  const opened = openChemDraftPayload(`<CDXML><page id="1" BoundingBox="0 0 612 792"><embeddedobject id="40" BoundingBox="100 120 160 150" ${property}/></page></CDXML>`);
  expect(opened.document?.pages[0]!.objects.map(object => object.type)).toEqual(["graphic"]);
  const file = join(directory, `${name}.chemdraft`);
  await writeFile(file, exportDocumentToCdxml(opened.document!).contents);
  return file;
}

describe("render-document draws pictures imported from CDXML embedded objects", { timeout: 60_000 }, () => {
  it("draws an embedded PNG from its own PNG data", async () => {
    const input = await savedPicture("picture", `PNG="${Buffer.from(PNG, "base64").toString("hex").toUpperCase()}"`);
    const output = join(directory, "picture.svg");
    const rendered = await run(["render-document", "--document", input, "--out", output]);
    expect(rendered.code, rendered.stderr.join("\n")).toBe(0);
    expect(await readFile(output, "utf8")).toContain(`href="data:image/png;base64,${PNG}"`);
  });

  it("draws an embedded JPEG from its own JPEG bytes", async () => {
    const input = await savedPicture("jpeg-picture", `JPEG="${JPEG.toString("hex").toUpperCase()}"`);
    const output = join(directory, "jpeg-picture.svg");
    const rendered = await run(["render-document", "--document", input, "--out", output]);
    expect(rendered.code, rendered.stderr.join("\n")).toBe(0);
    expect(await readFile(output, "utf8")).toContain(`href="data:image/jpeg;base64,${JPEG.toString("base64")}"`);
  });
});
