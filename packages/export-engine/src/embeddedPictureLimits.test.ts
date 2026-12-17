import { describe, expect, it } from "vitest";
import { MAX_EMBEDDED_JPEG_PICTURE_CHARS } from "@chemdraft/cdx-compat";
import { MAX_SVG_SOURCE_CHARS } from "./svgSafety";

// cdx-compat may not import export-engine (AGENTS.md section 6), so it holds its own copy of this limit.
describe("the embedded JPEG picture limit", () => {
  it("equals the most SVG text export reads, so every JPEG picture a CDX or CDXML file opens with can be exported", () => {
    expect(MAX_EMBEDDED_JPEG_PICTURE_CHARS).toBe(MAX_SVG_SOURCE_CHARS);
  });
});
