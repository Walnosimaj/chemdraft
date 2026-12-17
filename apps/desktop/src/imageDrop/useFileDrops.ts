/**
 * File and picture drops of the document window, moved as identical text out of `MainWindow()`. The
 * window calls the hook where the text stood, so its hooks and effects keep their order. Dropped documents
 * open through the window's own open path, which enters as the host's two open callbacks. No module-level
 * state: each window that calls the hook has its own drop queue.
 */
import { useCallback, useEffect, useRef } from "react";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { isBlockedByModalDialog } from "@chemdraft/shortcut-engine";
import { preserveChemistry, type CommitChemistryPolicy } from "../commitChemistryGuard";
import type { DocumentOpenRequest } from "../documentWindow/files/nativeFiles";
import { readBrowserDocumentFile } from "../documentText";
import { createNativeSavePayload } from "../documentWorkflow";
import { PluginWriteGateTimeoutError, type PluginWriteGate } from "../plugins/applyPluginDocumentPatch";
import { isDesktopRuntime } from "../window-manager";
import { listenCurrentWindowEvent } from "../window-manager/tauriEvents";
import { handleDroppedFiles, type DroppedImageInsertion, type DroppedImageSource } from "./dropHandler";
import { DOCUMENT_FILE_DROP_EVENT, DOCUMENT_FILE_DROP_MISSED_EVENT, DOCUMENT_FILE_DROP_MISSED_STATUS, browserDropClientPoint, drawableCanvasRect, dropPagePoint, nativeDropClientPoint, type DocumentFileDropPayload, type DropClientPoint } from "./dropPosition";
import { insertDroppedImages, type PagePointLike } from "./insertDroppedImages";
import type { PreparedDroppedImage } from "./prepareDroppedImage";
import { savedDocumentBytes } from "./dropDocumentBudget";
import { browserImageDecoders } from "./rasterDecode";
import { browserDroppedImageSource, nativeDroppedImageSource } from "./readDroppedFile";

export interface FileDropHost {
  activeDocumentTabIdRef: { readonly current: string };
  documentIdentityRef: { readonly current: number };
  mountedRef: { readonly current: boolean };
  quitInteractionRef: { readonly current: boolean };
  closeTabPromptRef: { readonly current: unknown };
  documentSessionHydratedRef: { readonly current: boolean };
  pageFitPendingRef: { readonly current: number };
  tableCellEditorRef: { readonly current: unknown };
  activeAtomLabelEditRef: { readonly current: unknown };
  activeTextEditObjectIdRef: { readonly current: string | undefined };
  canvasRegionRef: { readonly current: HTMLElement | null };
  pageRef: { readonly current: HTMLElement | null };
  viewportRef: { readonly current: { scale: number } };
  documentRef: { readonly current: ChemDraftDocument };
  savePayloadCacheRef: { readonly current: WeakMap<ChemDraftDocument, ReturnType<typeof createNativeSavePayload>> };
  RULER_THICKNESS: number;
  nativePathBasename: (path: string) => string;
  setStatus: (status: string) => void;
  setTabStatus: (tabId: string, message: string) => boolean;
  viewportCentrePagePoint: () => PagePointLike;
  commitDocumentChangeWithPageFit: (update: (current: ChemDraftDocument) => ChemDraftDocument, label: string,
    onCommit: undefined, assertFinalDocument: undefined, chemistry: CommitChemistryPolicy) => boolean;
  resetPasteUiState: () => void;
  canvasWriteGate: () => PluginWriteGate | undefined;
  openDocumentBatch: (requests: readonly DocumentOpenRequest[]) => Promise<string | undefined>;
  openDroppedDocumentPaths: (paths: readonly string[]) => Promise<string | undefined>;
}

export function useFileDrops(host: FileDropHost): void {
  const {
    activeDocumentTabIdRef, documentIdentityRef, mountedRef, quitInteractionRef, closeTabPromptRef,
    documentSessionHydratedRef, pageFitPendingRef, tableCellEditorRef, activeAtomLabelEditRef,
    activeTextEditObjectIdRef, canvasRegionRef, pageRef, viewportRef, documentRef, savePayloadCacheRef,
    RULER_THICKNESS, nativePathBasename, setStatus, setTabStatus, viewportCentrePagePoint,
    commitDocumentChangeWithPageFit, resetPasteUiState, canvasWriteGate, openDocumentBatch,
    openDroppedDocumentPaths
  } = host;

  // Dropped pictures: prepared one drop at a time, so two drops never interleave their commits.
  const imageDropQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  // Why the open document cannot take a dropped picture now; the same guards as Paste Picture.
  const imageDropRefusal = useCallback((): string | undefined => {
    if (quitInteractionRef.current) return "ChemDraft is quitting.";
    if (closeTabPromptRef.current) return "answer the close-tab question first.";
    if (!documentSessionHydratedRef.current) return "the restored documents are still loading; try the drop again in a moment.";
    if (isBlockedByModalDialog(null)) return "close the open dialog first.";
    if (pageFitPendingRef.current) return "answer the page size question first.";
    if (tableCellEditorRef.current) return "finish editing the table cell first.";
    if (activeAtomLabelEditRef.current) return "finish editing the atom label first.";
    if (activeTextEditObjectIdRef.current) return "finish editing the text first.";
    return undefined;
  }, []);
  /**
   * The drop point in page units, read when the drop happens. A drop outside the drawable canvas
   * (toolbar, tab strip, rulers, scrollbars) lands at the nearest point of the visible page; a drop without a
   * position (a synthetic event) at the visible centre, as Paste Picture does.
   */
  const droppedImagePagePoint = useCallback((client: DropClientPoint | undefined): PagePointLike => {
    const canvas = canvasRegionRef.current;
    const page = pageRef.current;
    if (!client || !canvas || !page) return viewportCentrePagePoint();
    // The drawable area, as `isCanvasDrawingPress` reads it: no rulers, no scrollbars.
    const drawable = drawableCanvasRect(canvas, canvas.classList.contains("rulers-visible") ? RULER_THICKNESS : 0);
    return dropPagePoint(client, drawable, page.getBoundingClientRect(), viewportRef.current.scale, documentRef.current.pages[0]!);
  }, [viewportCentrePagePoint]);
  /**
   * One drop, either route. The target tab, its document and the point are fixed at drop time; the
   * pictures are committed only into that same document, as one "Insert Image" undo entry, after the
   * asynchronous read and decode. A document that changed tab (or was replaced in its tab) is never
   * written to: the status says so instead. The edit guards are checked at drop time, so a refusal is
   * reported at once, and again at commit. The commit waits, as a plugin's write does, for any live
   * canvas gesture to end (a resize, move or drawing commits from its own starting snapshot and would
   * wipe the pictures), and is refused if the canvas stays busy.
   */
  const runFileDrop = useCallback(<T,>(files: readonly T[], client: DropClientPoint | undefined, route: {
    nameOf(file: T): string;
    imageSource(file: T): DroppedImageSource;
    openDocuments(files: T[]): Promise<string | undefined>;
  }) => {
    const tabId = activeDocumentTabIdRef.current;
    // "Reading…", the result and any failure belong to the tab the drop landed on, wherever the user
    // has gone since (a tab that has closed meanwhile: the active one). The whole outcome is also
    // shown on the tab active at the end, so a refusal is never only on a tab out of sight.
    const setDropStatus = (message: string) => {
      if (!setTabStatus(tabId, message)) setTabStatus(activeDocumentTabIdRef.current, message);
    };
    const showOutcome = (message: string) => { setTabStatus(activeDocumentTabIdRef.current, message); };
    // Bumped whenever the active document is replaced or another tab is installed (as for plugin
    // writes): a picture is only ever inserted into the document it was dropped on.
    const documentIdentity = documentIdentityRef.current;
    const point = droppedImagePagePoint(client);
    const insertImages = (images: PreparedDroppedImage[]): DroppedImageInsertion => {
      if (!mountedRef.current || activeDocumentTabIdRef.current !== tabId || documentIdentityRef.current !== documentIdentity) {
        return { ok: false, reason: "the document of the drop is no longer the active tab; try the drop again." };
      }
      const refusal = imageDropRefusal();
      if (refusal) return { ok: false, reason: refusal };
      let scaledToPage: readonly string[] = [];
      let failure: string | undefined;
      const committed = commitDocumentChangeWithPageFit(document => {
        try {
          const inserted = insertDroppedImages(document, images, point);
          scaledToPage = inserted.scaledToPage;
          return inserted.document;
        } catch (error) {
          failure = error instanceof Error ? error.message : String(error);
          return document;
        }
      }, "Insert Image", undefined, undefined, preserveChemistry("paste"));
      if (!committed) return { ok: false, reason: failure ?? "the document did not accept the insertion." };
      // Like Paste Picture: the pictures stay selected and the canvas has focus, so the first Undo
      // undoes the drop rather than a field's text history.
      resetPasteUiState();
      canvasRegionRef.current?.focus({ preventScroll: true });
      return { ok: true, scaledToPage };
    };
    return handleDroppedFiles(files, {
      ...route, insertImages, decoders: browserImageDecoders, setStatus: setDropStatus, showOutcome,
      insertRefusal: imageDropRefusal,
      documentBytes: () => {
        // What File > Save would write for this very document (the session keeps its native JSON instead).
        const current = documentRef.current;
        let payload = savePayloadCacheRef.current.get(current);
        if (!payload) {
          payload = createNativeSavePayload(current);
          savePayloadCacheRef.current.set(current, payload);
        }
        return savedDocumentBytes(payload.contents);
      },
      whenIdle: <R,>(commit: () => R): Promise<R> => {
        const gate = canvasWriteGate();
        if (!gate) return Promise.resolve().then(commit);
        return gate.run(commit).catch((error: unknown) => {
          throw new Error(error instanceof PluginWriteGateTimeoutError
            ? "the canvas stayed busy with another edit; try the drop again."
            : error instanceof Error ? error.message : String(error));
        });
      },
      serialize: task => {
        const run = imageDropQueueRef.current.then(task);
        imageDropQueueRef.current = run.catch(() => undefined);
        return run;
      }
    }).catch((error: unknown) => {
      const message = `Couldn't finish the drop: ${error instanceof Error ? error.message : String(error)}`;
      setDropStatus(message);
      showOutcome(message);
    });
  }, [commitDocumentChangeWithPageFit, droppedImagePagePoint, imageDropRefusal, resetPasteUiState, setTabStatus]);

  const dropNativePaths = useCallback((paths: readonly string[], client: DropClientPoint | undefined) =>
    runFileDrop(paths, client, { nameOf: nativePathBasename, imageSource: nativeDroppedImageSource,
      openDocuments: openDroppedDocumentPaths }), [openDroppedDocumentPaths, runFileDrop]);
  // The native drop listener below is registered once per mount and calls the latest handler, so a
  // re-created `dropNativePaths` (after a page-size change, say) never leaves a gap with no listener.
  const dropNativePathsRef = useRef(dropNativePaths);
  dropNativePathsRef.current = dropNativePaths;

  const dropBrowserFiles = useCallback((files: readonly File[], client: DropClientPoint | undefined) =>
    runFileDrop(files, client, { nameOf: file => file.name, imageSource: browserDroppedImageSource,
      // The document path exactly as before the picture drop existed.
      openDocuments: entries => openDocumentBatch(entries.map(file => ({ contents: () => readBrowserDocumentFile(file), displayName: file.name }))) }),
  [openDocumentBatch, runFileDrop]);

  useEffect(() => {
    if (!isDesktopRuntime()) return undefined;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    // Not `tauri://drag-drop`: its macOS position is measured from under the title bar. Rust sends
    // this one, once per drop, with the position made relative to the page (`file_drop.rs`).
    void listenCurrentWindowEvent<DocumentFileDropPayload>(DOCUMENT_FILE_DROP_EVENT, (event) => {
      if (disposed || closeTabPromptRef.current || quitInteractionRef.current) return;
      // Pixels per CSS pixel right now, including any webview zoom, for Windows' physical position.
      const client = nativeDropClientPoint(event.payload, window.devicePixelRatio);
      void dropNativePathsRef.current(event.payload.paths, client);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch(() => undefined);
    // Linux (linux_file_drop.rs): a file drag ended over this window without a drop. Say so.
    let unlistenMissed: (() => void) | undefined;
    void listenCurrentWindowEvent<null>(DOCUMENT_FILE_DROP_MISSED_EVENT, () => {
      if (disposed || closeTabPromptRef.current || quitInteractionRef.current) return;
      setStatus(DOCUMENT_FILE_DROP_MISSED_STATUS);
    }).then((stop) => {
      if (disposed) stop();
      else unlistenMissed = stop;
    }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); unlistenMissed?.(); };
  }, []);

  // The web build: a file dropped anywhere in the document window (the canvas, a toolbar, the tab
  // strip) is taken here. `main.tsx` keeps every other drop from navigating. The desktop webviews
  // hand file drops to the native event above instead (WebView2 has external drops switched off,
  // WKWebView and WebKitGTK give them to the native handler), so this stays as the canvas handler
  // always was: registered in every runtime.
  useEffect(() => {
    const onDrop = (event: DragEvent) => {
      const files = event.dataTransfer?.files;
      if (!files?.length) return;
      event.preventDefault();
      if (closeTabPromptRef.current) return;
      if (isBlockedByModalDialog(event.target)) {
        setStatus("Close the open dialog, then drop the files again.");
        return;
      }
      void dropBrowserFiles(Array.from(files), browserDropClientPoint(event));
    };
    window.addEventListener("drop", onDrop);
    return () => window.removeEventListener("drop", onDrop);
  }, [dropBrowserFiles]);
}
