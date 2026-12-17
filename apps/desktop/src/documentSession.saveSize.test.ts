/**
 * The document-save size refusal (`reopenLimitBytes`, `assertDocumentSaveReopenable`) belongs to
 * File ▸ Save, Save As and the web download only. The working-document autosave must keep writing a
 * document of any size: a drawing that silently stopped being autosaved would lose work in a crash.
 *
 * The session is written by `saveDocumentSession` (Tauri `save_document_session`, which Rust writes as
 * opaque JSON), never by the fs plugin, `writeNativeExportResult` or `downloadExportResult`.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "@chemdraft/chem-core";
import type { TextExportResult } from "@chemdraft/export-engine";
import {
  buildDocumentSessionEnvelope, buildDocumentTabsSession, createDocumentSessionSource, type DocumentSessionContents
} from "./documentSession";
import { assertDocumentSaveReopenable, utf8ByteLength } from "./documentSaveSize";
import { MAX_OPEN_DOCUMENT_BYTES } from "./documentText";
import { writeNativeExportResult } from "./documentWindow/files/nativeFiles";
import { saveDocumentSession } from "./window-manager";

const core = vi.hoisted(() => ({ invoke: vi.fn(async (_command: string, _args?: unknown) => undefined) }));
vi.mock("@tauri-apps/api/core", () => core);

// The session must never reach the fs plugin; any call fails the test through the assertions below.
const fs = vi.hoisted(() => ({ writeTextFile: vi.fn(async () => {}), writeFile: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-fs", () => fs);

vi.mock("./documentSaveSize", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./documentSaveSize")>();
  return { ...actual, assertDocumentSaveReopenable: vi.fn(actual.assertDocumentSaveReopenable) };
});

const tauriGlobal = globalThis as typeof globalThis & { __TAURI_INTERNALS__?: unknown };

describe("autosave of a document over the 64 MB open limit", () => {
  let source: DocumentSessionContents;

  beforeAll(() => {
    tauriGlobal.__TAURI_INTERNALS__ = {};
    // A real document whose native JSON, the form the session keeps, is over the limit.
    source = createDocumentSessionSource(createEmptyDocument({ title: "a".repeat(MAX_OPEN_DOCUMENT_BYTES + 1) }));
  }, 60_000);

  afterAll(() => {
    delete tauriGlobal.__TAURI_INTERNALS__;
  });

  beforeEach(() => {
    core.invoke.mockClear();
    fs.writeTextFile.mockClear();
    fs.writeFile.mockClear();
    vi.mocked(assertDocumentSaveReopenable).mockClear();
  });

  function session() {
    const tab = buildDocumentSessionEnvelope(source, { path: "/Users/chemist/big.chemdraft", dirty: true }, "big.chemdraft", false);
    return buildDocumentTabsSession([tab], 0);
  }

  it("is over the limit in its serialized form", () => {
    expect(utf8ByteLength(source.contents)).toBeGreaterThan(MAX_OPEN_DOCUMENT_BYTES);
    expect(utf8ByteLength(JSON.stringify(session()))).toBeGreaterThan(MAX_OPEN_DOCUMENT_BYTES);
  });

  it("still writes, for the strict flush (quit, updater) and the background autosave alike", async () => {
    for (const strict of [true, false]) {
      core.invoke.mockClear();
      const envelope = session();
      await expect(saveDocumentSession(envelope, { strict })).resolves.toBeUndefined();
      // Compared by identity and boolean only: a failing matcher would print 64 MB of text.
      expect(core.invoke).toHaveBeenCalledTimes(1);
      const [command, args] = core.invoke.mock.calls[0]! as [string, { state: unknown }];
      expect(command).toBe("save_document_session");
      expect(args.state === envelope).toBe(true);
      // What the IPC sends: the whole document, not truncated or dropped.
      const sent = JSON.parse(JSON.stringify(args.state)) as { tabs: Array<{ contents: string }> };
      expect(sent.tabs[0]!.contents === source.contents).toBe(true);
    }
    expect(assertDocumentSaveReopenable).not.toHaveBeenCalled();
    expect(fs.writeTextFile).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it("is the very content a marked document save would refuse", async () => {
    const save: TextExportResult & { reopenLimitBytes: number } = {
      format: "cdxml", kind: "text", mimeType: "chemical/x-cdxml", extension: "chemdraft",
      contents: source.contents, warnings: [], reopenLimitBytes: MAX_OPEN_DOCUMENT_BYTES
    };
    await expect(writeNativeExportResult("/Users/chemist/big.chemdraft", save)).rejects.toThrow(/ChemDraft can open/);
    expect(fs.writeTextFile).not.toHaveBeenCalled();
    // The spy sees the writers' check, so its silence during the session write above means something.
    expect(assertDocumentSaveReopenable).toHaveBeenCalledTimes(1);
  });

  it("is built and written without the save-size check's module or writers", () => {
    const sessionModule = readFileSync(new URL("./documentSession.ts", import.meta.url), "utf8");
    for (const name of ["documentSaveSize", "documentFileFormats", "nativeFiles", "reopenLimitBytes",
      "createDocumentFileSave", "writeNativeExportResult", "downloadExportResult"]) {
      expect(sessionModule).not.toContain(name);
    }
  });
});
