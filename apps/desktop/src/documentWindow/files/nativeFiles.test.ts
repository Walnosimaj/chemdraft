import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BinaryExportResult, TextExportResult } from "@chemdraft/export-engine";
import { MAX_OPEN_DOCUMENT_BYTES } from "../../documentText";
import {
  assertDocumentSaveReopenable, documentSaveTooLargeMessage, exportResultByteLength, formatSaveMegabytes, isDocumentSaveSizeError,
  utf8ByteLength
} from "../../documentSaveSize";
import { downloadExportResult, writeNativeExportResult, writeNativeTextFile } from "./nativeFiles";

const fs = vi.hoisted(() => ({ writeTextFile: vi.fn(async () => {}), writeFile: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-fs", () => fs);

const MB = 1024 * 1024;

function textSave(contents: string, reopenLimitBytes?: number): TextExportResult & { reopenLimitBytes?: number } {
  return { format: "cdxml", kind: "text", mimeType: "chemical/x-cdxml", extension: "chemdraft", contents, warnings: [],
    ...(reopenLimitBytes === undefined ? {} : { reopenLimitBytes }) };
}

function binarySave(length: number, reopenLimitBytes?: number): BinaryExportResult & { reopenLimitBytes?: number } {
  return { format: "cdx", kind: "binary", mimeType: "chemical/x-cdx", extension: "cdx", bytes: new Uint8Array(length), warnings: [],
    ...(reopenLimitBytes === undefined ? {} : { reopenLimitBytes }) };
}

describe("document save size", () => {
  it("counts text as the UTF-8 bytes the writers put on disk", () => {
    for (const text of ["", "abc", "é", "€", "😀", "aé€😀", "﻿<CDXML/>", "\ud800", "x\udc00y", "\ud83d"]) {
      expect(utf8ByteLength(text)).toBe(new TextEncoder().encode(text).byteLength);
    }
    expect(exportResultByteLength(textSave("é€😀"))).toBe(2 + 3 + 4);
    expect(exportResultByteLength(binarySave(17))).toBe(17);
  });

  it("allows a save just under and exactly at the limit and refuses one byte over", () => {
    expect(() => assertDocumentSaveReopenable(textSave("a".repeat(99), 100))).not.toThrow();
    expect(() => assertDocumentSaveReopenable(textSave("a".repeat(100), 100))).not.toThrow();
    expect(() => assertDocumentSaveReopenable(textSave("a".repeat(101), 100))).toThrow(/ChemDraft can open/);
    expect(() => assertDocumentSaveReopenable(binarySave(99, 100))).not.toThrow();
    expect(() => assertDocumentSaveReopenable(binarySave(100, 100))).not.toThrow();
    expect(() => assertDocumentSaveReopenable(binarySave(101, 100))).toThrow(/ChemDraft can open/);
  });

  it("counts multi-byte text in bytes, not characters", () => {
    // 40 characters, 120 bytes.
    expect(() => assertDocumentSaveReopenable(textSave("€".repeat(40), 100))).toThrow(/ChemDraft can open/);
    // 12 emoji (4 bytes each), a euro sign (3) and 49 ASCII letters: exactly 100 bytes.
    expect(() => assertDocumentSaveReopenable(textSave("😀".repeat(12) + "€" + "a".repeat(49), 100))).not.toThrow();
    expect(utf8ByteLength("😀".repeat(12) + "€" + "a".repeat(49))).toBe(100);
  });

  it("checks the real 64 MB limit at, and one byte over", () => {
    expect(() => assertDocumentSaveReopenable(binarySave(MAX_OPEN_DOCUMENT_BYTES, MAX_OPEN_DOCUMENT_BYTES))).not.toThrow();
    expect(() => assertDocumentSaveReopenable(textSave("a".repeat(MAX_OPEN_DOCUMENT_BYTES), MAX_OPEN_DOCUMENT_BYTES))).not.toThrow();
    expect(() => assertDocumentSaveReopenable(binarySave(MAX_OPEN_DOCUMENT_BYTES + 1, MAX_OPEN_DOCUMENT_BYTES)))
      .toThrow("This drawing would save as 64.1 MB, over the 64 MB limit ChemDraft can open. " +
        "Remove or shrink a large picture or object, then save again.");
    // Under the limit in characters, over it in bytes.
    expect(() => assertDocumentSaveReopenable(textSave("é".repeat(MAX_OPEN_DOCUMENT_BYTES / 2 + 1), MAX_OPEN_DOCUMENT_BYTES)))
      .toThrow(/^This drawing would save as 64\.1 MB, over the 64 MB limit/);
  });

  it("formats sizes in the open check's MB, rounded up", () => {
    expect(formatSaveMegabytes(70.1 * MB)).toBe("70.1 MB");
    expect(formatSaveMegabytes(64 * MB + 1)).toBe("64.1 MB");
    expect(documentSaveTooLargeMessage(undefined)).toMatch(/^This drawing would save as more than 64 MB, over the 64 MB limit/);
  });

  it("never checks an ordinary export", () => {
    expect(() => assertDocumentSaveReopenable(textSave("a".repeat(MAX_OPEN_DOCUMENT_BYTES + 1)))).not.toThrow();
    expect(() => assertDocumentSaveReopenable(binarySave(MAX_OPEN_DOCUMENT_BYTES + 1))).not.toThrow();
  });
});

describe("writers refuse an oversized document save before writing", () => {
  beforeEach(() => {
    fs.writeTextFile.mockClear();
    fs.writeFile.mockClear();
  });

  it("writes nothing natively for an oversized text or binary save", async () => {
    await expect(writeNativeExportResult("/d/big.chemdraft", textSave("€".repeat(40), 100))).rejects.toThrow(/ChemDraft can open/);
    await expect(writeNativeExportResult("/d/big.cdx", binarySave(101, 100), true)).rejects.toThrow(/ChemDraft can open/);
    expect(fs.writeTextFile).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it("refuses a save marked too large to serialize, before writing, in the refusal's own words", async () => {
    const message = documentSaveTooLargeMessage(undefined);
    await expect(writeNativeExportResult("/d/huge.chemdraft", { ...textSave("", MAX_OPEN_DOCUMENT_BYTES), reopenRefusal: message }))
      .rejects.toThrow(message);
    await expect(writeNativeExportResult("/d/huge.cdx", { ...binarySave(0, MAX_OPEN_DOCUMENT_BYTES), reopenRefusal: message }, true))
      .rejects.toThrow(message);
    expect(fs.writeTextFile).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it("tells a size failure from any other serialization failure", () => {
    for (const message of ["Invalid string length", "Invalid array length", "Invalid typed array length: 9", "Array buffer allocation failed", "Out of memory"]) {
      expect(isDocumentSaveSizeError(new RangeError(message)), message).toBe(true);
    }
    expect(isDocumentSaveSizeError(Object.assign(new Error("allocation size overflow"), { name: "InternalError" }))).toBe(true);
    expect(isDocumentSaveSizeError(new Error("CDX export failed: file exceeds the 64 MB size limit"))).toBe(true);
    for (const error of [new RangeError("Maximum call stack size exceeded"), new Error("Invalid string length"), new TypeError("Out of memory"),
      new Error("CDX export failed: something else"), "Invalid string length", undefined]) {
      expect(isDocumentSaveSizeError(error), String(error)).toBe(false);
    }
    // Unrelated errors that only contain one of the engines' phrases are not size failures.
    for (const message of ["Unexpected invalid array length in plugin metadata", "Invalid string length in field x", "Invalid typed array length: abc",
      "invalid string length", "Array buffer allocation failed for preview", "Out of memory in worker"]) {
      expect(isDocumentSaveSizeError(new RangeError(message)), message).toBe(false);
    }
    expect(isDocumentSaveSizeError(Object.assign(new Error("allocation size overflow in parser"), { name: "InternalError" }))).toBe(false);
    expect(isDocumentSaveSizeError(new Error("CDX export failed: file exceeds the 64 MB size limit (detail)"))).toBe(false);
  });

  it("writes a document save at the limit, and ordinary exports of any size", async () => {
    await writeNativeExportResult("/d/ok.chemdraft", textSave("a".repeat(100), 100));
    await writeNativeExportResult("/d/ok.cdx", binarySave(100, 100));
    await writeNativeExportResult("/d/export.svg", textSave("a".repeat(101)));
    await writeNativeExportResult("/d/export.png", binarySave(101), true);
    expect(fs.writeTextFile).toHaveBeenCalledTimes(2);
    expect(fs.writeFile).toHaveBeenCalledTimes(2);
    expect(fs.writeFile).toHaveBeenLastCalledWith("/d/export.png", expect.any(Uint8Array), { createNew: true });
  });

  describe("at the real 64 MB limit, only the mark decides", () => {
    const overText = () => "a".repeat(MAX_OPEN_DOCUMENT_BYTES + 1);

    it("writes an unmarked text result over the limit", async () => {
      await writeNativeExportResult("/d/export.svg", textSave(overText()));
      // Compared by length and path only: a failing matcher would print 64 MB of text.
      const [path, contents] = fs.writeTextFile.mock.calls[0] as unknown as [string, string];
      expect(fs.writeTextFile).toHaveBeenCalledTimes(1);
      expect(path).toBe("/d/export.svg");
      expect(contents.length).toBe(MAX_OPEN_DOCUMENT_BYTES + 1);
    });

    it("refuses the same text when it carries the mark, before writing", async () => {
      await expect(writeNativeExportResult("/d/big.chemdraft", textSave(overText(), MAX_OPEN_DOCUMENT_BYTES)))
        .rejects.toThrow(/^This drawing would save as 64\.1 MB, over the 64 MB limit ChemDraft can open/);
      expect(fs.writeTextFile).not.toHaveBeenCalled();
    });

    it("writes an unmarked binary export over the limit", async () => {
      await writeNativeExportResult("/d/export.png", binarySave(MAX_OPEN_DOCUMENT_BYTES + 1));
      expect(fs.writeFile).toHaveBeenCalledTimes(1);
    });

    it("writes kept session drawings (writeNativeTextFile) of any size", async () => {
      await writeNativeTextFile("/d/Kept drawing 1.chemdraft", overText());
      expect(fs.writeTextFile).toHaveBeenCalledTimes(1);
    });
  });

  describe("web download", () => {
    const click = vi.fn();
    const createObjectURL = vi.fn(() => "blob:x");
    beforeEach(() => {
      click.mockClear();
      createObjectURL.mockClear();
      vi.stubGlobal("document", { createElement: () => ({ click }) });
      vi.stubGlobal("window", { setTimeout: () => 0 });
      vi.spyOn(URL, "createObjectURL").mockImplementation(createObjectURL);
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("downloads nothing for an oversized document save", () => {
      expect(() => downloadExportResult("big.chemdraft", textSave("€".repeat(40), 100))).toThrow(/ChemDraft can open/);
      expect(() => downloadExportResult("big.cdx", binarySave(101, 100))).toThrow(/ChemDraft can open/);
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
    });

    it("downloads nothing for a save marked too large to serialize", () => {
      const message = documentSaveTooLargeMessage(undefined);
      expect(() => downloadExportResult("huge.chemdraft", { ...textSave("", MAX_OPEN_DOCUMENT_BYTES), reopenRefusal: message })).toThrow(message);
      expect(() => downloadExportResult("huge.cdx", { ...binarySave(0, MAX_OPEN_DOCUMENT_BYTES), reopenRefusal: message })).toThrow(message);
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
    });

    it("downloads a document save within the limit and an ordinary export over it", () => {
      downloadExportResult("ok.chemdraft", textSave("a".repeat(100), 100));
      downloadExportResult("export.png", binarySave(101));
      expect(click).toHaveBeenCalledTimes(2);
    });
  });
});
