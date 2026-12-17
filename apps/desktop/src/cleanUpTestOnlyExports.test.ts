// cleanUpNativeMolecules2d and cleanUpSelectedNativeMolecule2d lay a molecule out without the Clean Up
// stereo guard, so they could turn a drawing into another stereoisomer. They are exported for layout
// tests only; app code must call cleanUpNativeMolecules2dGuarded. This test keeps it that way.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const TEST_ONLY = new Set(["cleanUpNativeMolecules2d", "cleanUpSelectedNativeMolecule2d"]);
const src = fileURLToPath(new URL(".", import.meta.url));

const isAppSource = (name: string) =>
  /\.([cm]?[jt]s|[jt]sx)$/.test(name) && !/\.d\.[cm]?ts$/.test(name) && !/\.test\.([cm]?[jt]s|[jt]sx)$/.test(name);

/** Every non-test .ts/.tsx/.js/.jsx/.mjs/.cjs (and .mts/.cts) file under src, outside testSupport/, as a path relative to src. */
function appFiles(dir = src): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "testSupport" || entry.name === "node_modules" ? [] : appFiles(path);
    }
    if (!isAppSource(entry.name)) return [];
    return [relative(src, path)];
  });
}

/** Identifiers and string literals in `file` that name a test-only export (comments are ignored). */
function testOnlyReferences(file: string): string[] {
  const text = readFileSync(join(src, file), "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false,
    /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && TEST_ONLY.has(node.text)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      found.push(`${file}:${line + 1} ${node.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("unguarded Clean Up layouts stay test-only", () => {
  const files = appFiles();

  it("scans the app sources, and its scanner finds the exports where they are defined", () => {
    expect(files).toContain("MainWindow.tsx");
    expect(files).toContain("documentWorkflow.ts");
    expect(files.some(file => file.startsWith("testSupport"))).toBe(false);
    expect(files.some(file => /\.test\./.test(file))).toBe(false);
    for (const name of ["a.ts", "a.tsx", "a.js", "a.jsx", "a.mjs", "a.cjs", "a.mts", "a.cts"]) expect(isAppSource(name), name).toBe(true);
    for (const name of ["a.d.ts", "a.test.ts", "a.test.tsx", "a.test.js", "a.test.mjs", "a.css", "a.json"]) expect(isAppSource(name), name).toBe(false);
    const defined = testOnlyReferences("documentWorkflow.ts").map(reference => reference.split(" ")[1]);
    expect(new Set(defined)).toEqual(TEST_ONLY);
  });

  it("no app file other than documentWorkflow.ts imports or references them", () => {
    const references = files.filter(file => file !== "documentWorkflow.ts").flatMap(testOnlyReferences);
    expect(references, "use cleanUpNativeMolecules2dGuarded in app code").toEqual([]);
  });
});
