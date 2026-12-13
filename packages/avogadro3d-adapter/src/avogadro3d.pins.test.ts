import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PINNED_AVOGADRO3D_GLUE_SHA256,
  PINNED_AVOGADRO3D_WASM_SHA256,
  PINNED_AVOGADROLIBS_COMMIT,
  PINNED_EIGEN_TARBALL_SHA256,
  PINNED_EIGEN_VERSION,
  PINNED_EMSCRIPTEN_VERSION
} from "./pins";

const vendorFile = (name: string) => new URL(`../vendor/${name}`, import.meta.url);
const sha256 = (name: string) => createHash("sha256").update(readFileSync(vendorFile(name))).digest("hex");
const buildDoc = readFileSync(vendorFile("BUILD.md"), "utf8");

describe("vendored Avogadro 3D module pins", () => {
  it.each([
    ["avogadro3d.js", PINNED_AVOGADRO3D_GLUE_SHA256],
    ["avogadro3d.wasm", PINNED_AVOGADRO3D_WASM_SHA256]
  ])("hashes %s against its committed pin", (name, expected) => {
    expect(sha256(name)).toBe(expected);
  });

  it("records the artifact hashes, source and toolchain pins, and build run", () => {
    for (const value of [
      PINNED_AVOGADRO3D_GLUE_SHA256,
      PINNED_AVOGADRO3D_WASM_SHA256,
      PINNED_AVOGADROLIBS_COMMIT,
      PINNED_EMSCRIPTEN_VERSION,
      PINNED_EIGEN_VERSION,
      PINNED_EIGEN_TARBALL_SHA256,
      "48851834023"
    ]) {
      expect(buildDoc).toContain(value);
    }
  });

  it("links no gemmi", () => {
    expect(readFileSync(vendorFile("link-map.txt"), "utf8")).not.toMatch(/gemmi/i);
  });

  it("names every committed license text in NOTICE", () => {
    const notice = readFileSync(new URL("../../../NOTICE", import.meta.url), "utf8");
    const licenses = readdirSync(vendorFile("licenses"), { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => entry.name);
    expect(licenses.length).toBeGreaterThan(0);
    for (const license of licenses) {
      expect(notice, license).toContain(`packages/avogadro3d-adapter/vendor/licenses/${license}`);
    }
  });
});
