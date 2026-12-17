// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { applyPatch, createImageGraphicObject } from "@chemdraft/chem-core";
import { exportDocumentToCdx, importCdx } from "@chemdraft/cdx-compat";
import { createDialogExportResult } from "./MainWindow";
import { applyNativeChainTool, createNativeSavePayload, createPhase4Document } from "./documentWorkflow";
import { createDocumentFileSave } from "./documentFileFormats";
import { desktopExportFormatDescriptors, getDesktopExportFormatDescriptor } from "./desktopExportFormats";
import { updateExportDialogFormat } from "./dialogs/ExportForm";
import { exportFixture } from "./dialogs/exportTestFixtures";
import { picturePngBase64 } from "./testSupport/imageFixture";
import { MAX_OPEN_DOCUMENT_BYTES } from "./documentText";
import { downloadExportResult, writeNativeExportResult } from "./documentWindow/files/nativeFiles";

const fs = vi.hoisted(() => ({ writeTextFile: vi.fn(async () => {}), writeFile: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-fs", async (importOriginal) => ({ ...await importOriginal<typeof import("@tauri-apps/plugin-fs")>(), ...fs }));

// Passes through to the real writer; one test makes it hit its own 64 MB limit.
vi.mock("@chemdraft/cdx-compat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@chemdraft/cdx-compat")>();
  return { ...actual, exportDocumentToCdx: vi.fn(actual.exportDocumentToCdx) };
});
// Passes through too; tests make serialization fail the way a document too large for the engine does.
vi.mock("./documentWorkflow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./documentWorkflow")>();
  return { ...actual, createNativeSavePayload: vi.fn(actual.createNativeSavePayload) };
});

describe("desktop CDX save and export", () => {
  const document = applyNativeChainTool(createPhase4Document("Binary saving"), { x: 100, y: 100 }, { x: 180, y: 100 });

  it.each(["/drawings/new.cdx", "C:\\drawings\\existing.CDX"])("saves %s with the exact native payload and codec warnings", path => {
    const result = createDocumentFileSave(document, path);
    expect(result.kind).toBe("binary");
    if (result.kind !== "binary") throw new Error("Expected CDX bytes");
    expect(result.bytes).toEqual(exportDocumentToCdx(document, { embedNativePayload: true }).bytes);
    expect(result.warnings).toEqual(exportDocumentToCdx(document, { embedNativePayload: true }).warnings);
    expect(importCdx(result.bytes).source).toBe("native-payload");
    expect(result.filename).toBe(path.split(/[\\/]/).pop());
  });

  it("keeps default, .chemdraft and .cdxml saves on the existing text path", () => {
    for (const path of [undefined, "drawing.chemdraft", "drawing.cdxml"]) {
      const result = createDocumentFileSave(document, path);
      expect(result.kind === "text" && result.contents).toBe(createNativeSavePayload(document).contents);
    }
  });

  it("offers CDX in Export and writes visible binary bytes without the native payload", async () => {
    const state = updateExportDialogFormat({ ...exportFixture(), busy: false }, "cdx");
    expect(state.filename.endsWith(".cdx")).toBe(true);
    expect(desktopExportFormatDescriptors.find(format => format.id === "cdx")).toBe(getDesktopExportFormatDescriptor("cdx"));
    expect(getDesktopExportFormatDescriptor("cdx").status).toBe("implemented");
    const result = await createDialogExportResult(document, state);
    expect(result.kind).toBe("binary");
    if (result.kind !== "binary") throw new Error("Expected CDX bytes");
    const expected = exportDocumentToCdx(document, { embedNativePayload: false });
    expect(result.bytes).toEqual(expected.bytes);
    expect(result.warnings).toEqual(expected.warnings);
    const reopened = importCdx(result.bytes);
    expect(reopened.source).toBe("external-cdxml");
    expect(reopened.document?.pages[0].objects.filter(object => object.type === "molecule")).toHaveLength(1);
  });
});

describe("picture notes on Save, Save As and Export", () => {
  const base = createPhase4Document("Picture notes");
  const picture = createImageGraphicObject({ mimeType: "image/png", dataBase64: picturePngBase64, center: { x: 200, y: 200 }, id: "image-1" });
  const document = applyPatch(base, { op: "addObject", pageId: base.pages[0]!.id, object: picture });
  const pictureNotes = (warnings: readonly { code: string }[]) => warnings.filter(warning => warning.code === "cdxml.picture_not_saved");

  it("drops the note only when the destination is a .chemdraft file, which keeps the picture", () => {
    // Save without a path (the web build's download) and Save to a .chemdraft file.
    for (const path of [undefined, "/drawings/picture.chemdraft", "C:\\drawings\\Picture.CHEMDRAFT"]) {
      expect(pictureNotes(createDocumentFileSave(document, path).warnings), String(path)).toEqual([]);
    }
  });

  it("keeps the note for Save As .cdxml or .cdx, where other programs will not show the picture", () => {
    for (const path of ["/drawings/picture.cdxml", "C:\\drawings\\Picture.CDXML", "/drawings/picture.cdx"]) {
      expect(pictureNotes(createDocumentFileSave(document, path).warnings).map(warning => (warning as { sourceObjectId?: string }).sourceObjectId), path)
        .toEqual(["image-1"]);
    }
  });

  it("keeps the note for Export CDXML and CDX", async () => {
    for (const format of ["cdxml", "cdx"] as const) {
      const state = updateExportDialogFormat({ ...exportFixture(), busy: false }, format);
      const result = await createDialogExportResult(document, state);
      expect(pictureNotes(result.warnings), format).toHaveLength(1);
    }
  });
});

describe("document saves are marked for the reopen size check", () => {
  const document = applyNativeChainTool(createPhase4Document("Size limit"), { x: 100, y: 100 }, { x: 180, y: 100 });

  it("marks every Save and Save As destination, and never an Export", async () => {
    for (const path of [undefined, "a.chemdraft", "a.cdxml", "a.cdx"]) {
      expect(createDocumentFileSave(document, path).reopenLimitBytes, String(path)).toBe(MAX_OPEN_DOCUMENT_BYTES);
    }
    for (const format of ["cdxml", "cdx", "svg"] as const) {
      const result = await createDialogExportResult(document, updateExportDialogFormat({ ...exportFixture(), busy: false }, format));
      expect("reopenLimitBytes" in result, format).toBe(false);
    }
  });

  const tooLarge = "This drawing would save as more than 64 MB, over the 64 MB limit ChemDraft can open. " +
    "Remove or shrink a large picture or object, then save again.";

  it("refuses, without throwing, a .cdx save that hits the CDX writer's own 64 MB limit", () => {
    vi.mocked(exportDocumentToCdx).mockImplementationOnce(() => {
      throw new Error("CDX export failed: file exceeds the 64 MB size limit");
    });
    const result = createDocumentFileSave(document, "/d/big.cdx");
    expect(result).toMatchObject({ kind: "binary", filename: "big.cdx", reopenRefusal: tooLarge, reopenLimitBytes: MAX_OPEN_DOCUMENT_BYTES });
    expect(result.kind === "binary" && result.bytes.byteLength).toBe(0);
    vi.mocked(exportDocumentToCdx).mockImplementationOnce(() => { throw new Error("CDX export failed: something else"); });
    expect(() => createDocumentFileSave(document, "/d/other.cdx")).toThrow("CDX export failed: something else");
  });

  describe("a document too large for the engine to serialize", () => {
    const named = createPhase4Document("Huge plugin data");
    const engineLimits = [
      new RangeError("Invalid string length"),
      new RangeError("Invalid array length"),
      new RangeError("Invalid typed array length: 4294967296"),
      new RangeError("Array buffer allocation failed"),
      new RangeError("Out of memory"),
      Object.assign(new Error("allocation size overflow"), { name: "InternalError" })
    ];

    it.each(engineLimits.map(error => [error.message, error] as const))("comes back refused, not thrown, on %s", (_, error) => {
      for (const path of [undefined, "/d/Huge.chemdraft", "/d/huge.cdxml"]) {
        vi.mocked(createNativeSavePayload).mockImplementationOnce(() => { throw error; });
        const result = createDocumentFileSave(named, path);
        expect(result, String(path)).toMatchObject({
          kind: "text", contents: "", warnings: [], filename: "Huge-plugin-data.chemdraft",
          reopenRefusal: tooLarge, reopenLimitBytes: MAX_OPEN_DOCUMENT_BYTES
        });
      }
      vi.mocked(exportDocumentToCdx).mockImplementationOnce(() => { throw error; });
      expect(createDocumentFileSave(named, "C:\\d\\Huge.CDX")).toMatchObject({ kind: "binary", filename: "Huge.CDX", reopenRefusal: tooLarge });
    });

    it("names the refused save as the full save would be named", () => {
      vi.mocked(createNativeSavePayload).mockImplementationOnce(() => { throw new RangeError("Invalid string length"); });
      expect(createDocumentFileSave(named).filename).toBe(createNativeSavePayload(named).filename);
      const untitled = createPhase4Document("  ***  ");
      vi.mocked(createNativeSavePayload).mockImplementationOnce(() => { throw new RangeError("Invalid string length"); });
      expect(createDocumentFileSave(untitled).filename).toBe(createNativeSavePayload(untitled).filename);
    });

    it("is refused by both writers with the message, and nothing is written or downloaded", async () => {
      const click = vi.fn();
      const createElement = vi.spyOn(globalThis.document, "createElement").mockImplementation(() => ({ click }) as unknown as HTMLElement);
      fs.writeTextFile.mockClear();
      fs.writeFile.mockClear();
      try {
        for (const path of [undefined, "/d/huge.chemdraft", "/d/huge.cdx"]) {
          const stub = path?.endsWith(".cdx") ? vi.mocked(exportDocumentToCdx) : vi.mocked(createNativeSavePayload);
          stub.mockImplementationOnce(() => { throw new RangeError("Invalid string length"); });
          const result = createDocumentFileSave(named, path);
          await expect(writeNativeExportResult(path ?? "/d/huge.chemdraft", result)).rejects.toThrow(tooLarge);
          expect(() => downloadExportResult(result.filename, result)).toThrow(tooLarge);
        }
        expect(fs.writeTextFile).not.toHaveBeenCalled();
        expect(fs.writeFile).not.toHaveBeenCalled();
        expect(createElement).not.toHaveBeenCalled();
        expect(click).not.toHaveBeenCalled();
      } finally {
        createElement.mockRestore();
      }
    });

    it("still throws every other serialization failure unchanged", () => {
      for (const error of [new RangeError("Maximum call stack size exceeded"), new RangeError("toFixed() digits argument must be between 0 and 100"),
        new TypeError("Cannot read properties of undefined"), new Error("Invalid string length")]) {
        vi.mocked(createNativeSavePayload).mockImplementationOnce(() => { throw error; });
        expect(() => createDocumentFileSave(named)).toThrow(error);
        vi.mocked(exportDocumentToCdx).mockImplementationOnce(() => { throw error; });
        expect(() => createDocumentFileSave(named, "/d/huge.cdx")).toThrow(error);
      }
    });

    it("has a writable save once the document serializes again", () => {
      const result = createDocumentFileSave(named);
      expect(result.reopenRefusal).toBeUndefined();
      expect(result.kind === "text" && result.contents).toBe(createNativeSavePayload(named).contents);
    });
  });
});
