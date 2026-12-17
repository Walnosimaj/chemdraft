import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Test files that may name the main window's file in a string literal, and why. Every other test
 * that asserts on the main window's code reads it through readMainWindowSources(), so the
 * assertion keeps checking code after it moves out of that file.
 */
const MAY_NAME_THE_MAIN_WINDOW_FILE: Record<string, string> = {
  "engineImportBoundary.test.ts":
    "parses the raw file because lazy engine imports are allowed there and nowhere else",
  "testSupport/mainWindowSources.test.ts": "tests the helper against the raw file",
  "testSupport/mainWindowSources.dom.test.ts": "tests the helper against the raw file",
  "documentWindowBoundary.test.ts": "names the file that split-out code must not import",
  "buildStamp.test.ts":
    "lists the modules allowed to import the build stamp; it names the file and does not read it",
  "cleanUpTestOnlyExports.test.ts":
    "checks that its app-source scanner reaches the main window file; asserts nothing about its code"
};

// A string literal that names the file, with or without a leading path.
const namesTheFile = /["'`](?:[^"'`\n]*\/)?MainWindow\.tsx["'`]/;

const sourceFolder = () => path.resolve(process.cwd(), "apps/desktop/src");

function testFiles(folder: string, prefix = ""): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const relative = `${prefix}${entry.name}`;
    if (entry.isDirectory()) found.push(...testFiles(path.join(folder, entry.name), `${relative}/`));
    else if (/\.test\.tsx?$/.test(entry.name)) found.push(relative);
  }
  return found;
}

describe("source-text tests read the main window through the helper", () => {
  it("lets only the listed test files name the main window's file in a string literal", () => {
    const folder = sourceFolder();
    const naming = testFiles(folder)
      .filter(file => namesTheFile.test(readFileSync(path.join(folder, file), "utf8")))
      .sort();
    expect(
      naming,
      "A test file names the main window's file in a string literal. If it asserts on the main " +
        "window's code, read it through readMainWindowSources() from testSupport/mainWindowSources " +
        "instead, so the assertion still sees code that moves out of that file. If it only names " +
        "the file, add it to MAY_NAME_THE_MAIN_WINDOW_FILE with the reason."
    ).toEqual(Object.keys(MAY_NAME_THE_MAIN_WINDOW_FILE).sort());
  });

  it("gives every listed file a reason", () => {
    for (const [file, reason] of Object.entries(MAY_NAME_THE_MAIN_WINDOW_FILE)) {
      expect(reason.trim().length, file).toBeGreaterThan(0);
    }
  });
});
