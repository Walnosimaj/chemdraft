import { isEditableTarget } from "../editableTarget";
import { useExportPreviewEnabled } from "./useExportPreviewEnabled";
import { perfHook, perfProbe, perfSurfaceReady } from "../perf/runtime";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { detectDialogPlatform, dialogEnvelope, sameDialog, sameDialogExceptRevision, type DialogMessage } from "./dialogProtocol";
import { sendDialogMessage, subscribeDialogHost } from "./dialogTransport";
import { performFocusedFieldSelectAll } from "../editHistoryRouting";
import { ReactionConditionsForm } from "./ReactionConditionsForm";
import type { ReactionConditionsDraft } from "@chemdraft/document-workflow-core";
import { ArrangementSpacingForm } from "./ArrangementSpacingForm";
import { formatPageSizeFieldValue, PageSizeForm, type PageSizeDraft } from "./PageSizeForm";
import type { ExportDialogState, ExportOptions, ExportPreviewResult, ExportFrame } from "./exportOptions";
import { exportOptions } from "./exportOptionsValidation";
import { EngineInstallForm } from "./EngineInstallForm";
import { ToolInstallForm } from "./ToolInstallForm";
import { InsertTableForm } from "./InsertTableForm";
import { AtomProblemForm } from "./AtomProblemForm";
import { AppHandoffForm } from "../appHandoff/AppHandoffForm";
import { measureDialogContentWhenFontsReady, observeDialogContent, type DialogContentFit } from "./dialogContentFit";
const AboutWindow = lazy(() => import("../about/AboutWindow").then(module => ({ default: module.AboutWindow })));
const TourForm = lazy(() => import("../tour/TourForm").then(module => ({ default: module.TourForm })));
const VibeCodeGuideForm = lazy(() => import("./VibeCodeGuideForm").then(module => ({ default: module.VibeCodeGuideForm })));
const ExportForm = lazy(() => import("./ExportForm").then(module => ({ default: module.ExportForm })));
const CustomColorForm = lazy(() => import("./CustomColorForm").then(module => ({ default: module.CustomColorForm })));
const PageEnlargementForm = lazy(() => import("./PageEnlargementForm").then(module => ({ default: module.PageEnlargementForm })));
const PluginTextPromptForm = lazy(() => import("./PluginTextPromptForm").then(module => ({ default: module.PluginTextPromptForm })));
const StructureTemplatePicker = lazy(() => import("./StructureTemplatePicker").then(module => ({ default: module.StructureTemplatePicker })));

// Blank rejections must never overwrite a queued non-blank error: the
// Custom Color form unlatches its closing state only on a truthy error.
function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.trim() ? raw : "The action failed.";
}

export function DialogWindow({ hostId }: { hostId: string }) {
  useEffect(() => {
    const onMenu = (event: MouseEvent) => { if (!isEditableTarget(event.target)) event.preventDefault(); };
    window.document.addEventListener("contextmenu", onMenu);
    return () => window.document.removeEventListener("contextmenu", onMenu);
  }, []);
  // Keyed by host: every piece of dialog state belongs to one host, so a
  // host switch remounts clean instead of leaking the old dialog's state.
  return <DialogWindowContent key={hostId} hostId={hostId} />;
}

function DialogWindowContent({ hostId }: { hostId: string }) {
  const previewEnabled = useExportPreviewEnabled();
  const previewEnabledRef = useRef(previewEnabled);
  previewEnabledRef.current = previewEnabled;
  const [snapshot, setSnapshot] = useState<Extract<DialogMessage, { type: "snapshot" }>>();
  const [frame, setFrame] = useState<ExportFrame>();
  const [draft, setDraft] = useState<PageSizeDraft>();
  const [conditions, setConditions] = useState<ReactionConditionsDraft>();
  const [percent, setPercent] = useState(100);
  const currentPercent = useRef(percent);
  currentPercent.current = percent;
  const [preview, setPreview] = useState<string>();
  const previewRequestId = useRef<string | undefined>(undefined);
  const previewParts = useRef<{ count: number; chunks: string[] } | undefined>(undefined);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [exportDraft, setExportDraft] = useState<ExportDialogState>();
  const [notice, setNotice] = useState<string>();
  const [exported, setExported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const previewPending = useRef<{ id: string; resolve(value: ExportPreviewResult): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
  const clearPreview = () => { const pending = previewPending.current; previewPending.current = undefined; if (pending) { clearTimeout(pending.timer); pending.reject(new Error("Preview superseded")); } };
  useEffect(() => { if (!previewEnabled) clearPreview(); }, [previewEnabled]);
  const actionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const actionPending = useRef(false);
  const cancellationRequested = useRef(false);
  const pendingRequestId = useRef<string | undefined>(undefined);
  // A receipt (accepted/progress/terminal, or a cancel's accepted) proves
  // the send was delivered; a later rejection of that send is a lost reply
  // and must not clobber the state the receipt established. A set, not one
  // slot: an interrupted action and its cancel can both be acknowledged
  // while both sends are still in flight.
  const acknowledgedRequestIds = useRef(new Set<string>());
  // Receipt for an action interrupted by a cancel whose send is still in
  // flight: replayed if the cancel send fails and the dialog stays open.
  const interruptedReceipts = useRef<DialogMessage[]>([]);
  const cancellationRequestId = useRef<string | undefined>(undefined);
  const interruptedSendFailed = useRef(false);
  const deadlineFiredDuringCancel = useRef(false);
  const cancelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const messageHandler = useRef<((message: DialogMessage, replayed?: boolean) => void) | undefined>(undefined);
  const failCancellationRef = useRef<((e: unknown, interrupted: boolean, cancelId?: string) => void) | undefined>(undefined);
  const startCancelDeadlineRef = useRef<((interrupted: boolean) => void) | undefined>(undefined);
  const readySession = useRef<string | undefined>(undefined);
  const contentObservation = useRef<(() => void) | undefined>(undefined);
  const contentGeneration = useRef(0);
  const contentHost = useRef<string | undefined>(hostId);
  useEffect(() => {
    contentHost.current = hostId;
    return () => { contentHost.current = undefined; contentObservation.current?.(); };
  }, [hostId]);
  const startAcceptanceDeadline = () => {
    clearTimeout(actionTimer.current);
    actionTimer.current = setTimeout(() => {
      // Missing acceptance must never retry a mutation automatically. Cancel remains available.
      if (cancellationRequested.current && pendingRequestId.current !== cancellationRequestId.current) {
        // Interrupted action's deadline during a cancel flight: surfacing it
        // would unlatch the form's closing state mid-cancel. Remember it;
        // failCancellation re-arms the deadline if the dialog stays open.
        deadlineFiredDuringCancel.current = true;
        return;
      }
      if (cancellationRequested.current) {
        // The cancel itself was never acknowledged (guided-tour Skip):
        // release the latch so Skip can retry instead of swallowing clicks.
        cancellationRequested.current = false;
        cancellationRequestId.current = undefined;
        actionPending.current = false;
        setBusy(false);
      }
      setError("The drawing did not acknowledge this action. Close this window to continue; the action was not retried.");
    }, 10000);
  };
  useEffect(() => {
    const preventReload = (event: KeyboardEvent) => {
      const modifier = detectDialogPlatform() === "macos" ? event.metaKey : event.ctrlKey;
      if (modifier && event.key.toLowerCase() === "a") {
        event.preventDefault();
        performFocusedFieldSelectAll(document);
      }
      if (event.key === "F5" || (modifier && event.key.toLowerCase() === "r")) event.preventDefault();
    };
    window.addEventListener("keydown", preventReload);
    return () => window.removeEventListener("keydown", preventReload);
  }, []);
  useEffect(() => {
    let stopped = false;
    let stop: (() => void) | undefined;
    let latest: DialogMessage | undefined;
    const handleMessage = (message: DialogMessage, replayed = false) => {
      if (stopped) return;
      if (message.type === "snapshot") {
        if (latest && (message.sessionId !== latest.sessionId || message.snapshotRevision < latest.snapshotRevision)) return;
        // Replay must not replace the user's draft at the same revision.
        if (!latest || message.snapshotRevision > latest.snapshotRevision || message.dialogKind === "engineInstall" || message.dialogKind === "toolInstall" || message.dialogKind === "atomProblem" || message.dialogKind === "pluginTextPrompt" || message.dialogKind === "guidedTour") {
          setSnapshot(message);
          // The owner refuses an answer while Submit is off and drops its reservation; never leave the form busy.
          if (message.dialogKind === "pluginTextPrompt" && message.data.submitEnabled === false) { actionPending.current = false; setBusy(false); }
          if (message.dialogKind === "toolInstall" && (message.data.state.status === "failed" || message.data.state.status === "broken")) {
            clearTimeout(actionTimer.current);
            actionPending.current = false;
            pendingRequestId.current = undefined;
            setBusy(false);
          }
          if (message.dialogKind === "pageSize") setDraft({ width: formatPageSizeFieldValue(message.data.width), height: formatPageSizeFieldValue(message.data.height), unit: message.data.unit });
          else if (message.dialogKind === "arrangementSpacing") { setPercent(100); setPreview(undefined); }
          else if (message.dialogKind === "reactionConditions") setConditions(message.data.draft);
          else if (message.dialogKind === "export") { setExportDraft({ ...message.data.options, busy: false }); setFrame(message.data.frame); }
          latest = message;
        }
      } else if (latest && sameDialog(message, latest) && message.type === "preview" && message.requestId === previewRequestId.current && message.data.percent === currentPercent.current && !actionPending.current) {
        if (message.data.error) { clearTimeout(previewTimer.current); setError(message.data.error); setPreview(undefined); return; }
        const { index, count, chunk } = message.data;
        if (index === 0) previewParts.current = { count, chunks: [] };
        const parts = previewParts.current;
        if (!parts || parts.count !== count || index !== parts.chunks.length) {
          clearTimeout(previewTimer.current); previewRequestId.current = undefined;
          setError("Preview delivery was incomplete. Move the slider to try again."); setPreview(undefined); return;
        }
        parts.chunks.push(chunk);
        if (parts.chunks.length === count) {
          clearTimeout(previewTimer.current); setError(undefined);
          setPreview(`data:image/svg+xml;base64,${parts.chunks.join("")}`); previewParts.current = undefined;
        }
      } else if (latest && sameDialog(message, latest) && message.type === "result" && message.data.status === "frame" && message.data.frame) {
        // Keep the newest frame even while Choose is pending. A frame may arrive before
        // the picker receipt releases actionPending; dropping it loses that revision forever.
        // The form aborts its pending render when the frame changes. A repeat frame
        // leaves its preview key unchanged and must leave that request in flight.
        setFrame(message.data.frame);
      } else if (latest && sameDialog(message, latest) && message.type === "result" && message.requestId === previewPending.current?.id) {
        const pending = previewPending.current!;
        previewPending.current = undefined;
        clearTimeout(pending.timer);
        if (message.data.status === "preview" && message.data.preview) pending.resolve(message.data.preview);
        else pending.reject(new Error(message.data.error ?? "Preview unavailable"));
      } else if (latest && cancellationRequested.current && message.requestId === cancellationRequestId.current && message.requestId !== pendingRequestId.current && sameDialog(message, latest) && message.type === "result") {
        // The cancel was delivered but the owner failed to settle it and
        // published an error receipt under the cancel's own id: recover like a
        // failed cancel send.
        // An "accepted" for the cancel itself needs no action beyond
        // recording delivery, so a lost-reply rejection cannot undo it.
        if (message.data.status === "accepted") acknowledgedRequestIds.current.add(message.requestId);
        if (message.data.status === "error") {
          failCancellationRef.current?.(new Error(message.data.error ?? "Cancel failed"), pendingRequestId.current !== undefined);
        }
      } else if (latest && cancellationRequested.current && message.requestId !== cancellationRequestId.current && sameDialog(message, latest) && message.type === "result" && message.requestId === pendingRequestId.current) {
        // Receipt for an action interrupted by Cancel: ignored if the cancel
        // lands (window closes), replayed in order if its send fails. It
        // still proves the action send was delivered.
        acknowledgedRequestIds.current.add(message.requestId);
        // Delivery proven: an earlier lost-reply rejection of this send
        // must not make failCancellation release busy over the replay.
        interruptedSendFailed.current = false;
        interruptedReceipts.current.push(message);
      } else if (latest && (!cancellationRequested.current || message.requestId === cancellationRequestId.current) && (replayed ? sameDialogExceptRevision(message, latest) : sameDialog(message, latest)) && message.type === "result" && message.requestId === pendingRequestId.current) {
        // Replayed receipts were validated against the snapshot at queue
        // time; the owner may have published a newer revision during the
        // cancel flight, and re-validating the revision would drop the
        // terminal receipt and strand busy. Identity (owner/tab/kind/
        // session) is still checked; only the revision is bypassed.
        if (message.data.status === "accepted") {
          acknowledgedRequestIds.current.add(message.requestId);
          clearTimeout(actionTimer.current);
          deadlineFiredDuringCancel.current = false;
          setError(undefined);
          return;
        }
        if (message.data.status === "progress") {
          acknowledgedRequestIds.current.add(message.requestId);
          setNotice(message.data.notice);
          return;
        }
        // Terminal receipt: free the slot so a duplicate receipt is ignored
        // and a lost-reply send rejection cannot clobber the settled state.
        acknowledgedRequestIds.current.add(message.requestId);
        pendingRequestId.current = undefined;
        clearTimeout(actionTimer.current);
        deadlineFiredDuringCancel.current = false;
        if (message.data.status === "exported") setExported(true);
        if (latest.dialogKind === "export" && message.data.status === "exported" && !message.data.notice) {
          // The owner sends a notice for every warning-bearing export. Close clean exports
          // through the same host action as the form's Cancel and Close controls.
          cancellationRequested.current = true;
          pendingRequestId.current = undefined;
          const cancelId = crypto.randomUUID();
          cancellationRequestId.current = cancelId;
          startCancelDeadlineRef.current?.(false);
          void sendDialogMessage(hostId, { ...dialogEnvelope(latest), requestId: cancelId, type: "action", data: { action: "cancel" } }).catch(e => {
            if (cancellationRequestId.current !== cancelId || acknowledgedRequestIds.current.has(cancelId)) return;
            clearTimeout(cancelTimer.current);
            cancellationRequested.current = false; cancellationRequestId.current = undefined; actionPending.current = false; setBusy(false);
            const raw = e instanceof Error ? e.message : String(e);
            setError(raw.trim() ? raw : "Cancel failed");
          });
          return;
        }
        // A successful terminal receipt precedes native destruction. Never reopen Apply here.
        if (message.data.status !== "applied" || latest.dialogKind === "atomProblem") { actionPending.current = false; setBusy(false); }
        if (message.data.status === "picked" && message.data.destinationPath && message.data.filename) {
          const { destinationPath, filename } = message.data;
          setExportDraft(current => current ? { ...current, destinationPath, filename } : current);
        }
        if (latest.dialogKind === "guidedTour" && message.data.status === "error") cancellationRequested.current = false;
        setNotice(message.data.notice);
        setError(message.data.error?.trim() ? message.data.error
          : message.data.status === "error" ? "The action failed." : message.data.error);
      }
    };
    messageHandler.current = handleMessage;
    void subscribeDialogHost(hostId, handleMessage).then(unlisten => { if (stopped) unlisten(); else stop = unlisten; }).catch(e => { if (!stopped) setError(prev => prev?.trim() ? prev : errorText(e)); });
    return () => { stopped = true; stop?.(); clearTimeout(actionTimer.current); clearTimeout(cancelTimer.current); clearTimeout(previewTimer.current); clearPreview();
      // Host switch: cancel state belongs to the old host's dialog; a stale
      // latch would block the new dialog's first cancel and a late rejection
      // would error it.
      cancellationRequested.current = false; cancellationRequestId.current = undefined;
      interruptedReceipts.current = []; interruptedSendFailed.current = false; deadlineFiredDuringCancel.current = false; };
  }, [hostId]);
  // React committed the form, including first-field focus. Hidden webviews suspend rAF: never wait for it.
  // All content-fit forms use this path, including later notices and installation progress.
  const reportReady = useCallback((fitElement?: HTMLElement) => {
    if (!snapshot) return;
    if ((snapshot.dialogKind === "engineInstall" || snapshot.dialogKind === "toolInstall" || snapshot.dialogKind === "atomProblem" || snapshot.dialogKind === "guidedTour") && readySession.current === snapshot.sessionId) return;
    readySession.current = snapshot.sessionId;
    contentObservation.current?.();
    const generation = ++contentGeneration.current;
    const sendFit = (fit: DialogContentFit | undefined) =>
      sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId: crypto.randomUUID(), type: "ready", data: fit ?? {} });
    const sending = (fitElement ? measureDialogContentWhenFontsReady(fitElement) : Promise.resolve(undefined)).then(async fit => {
      if (generation !== contentGeneration.current || contentHost.current !== hostId) return;
      await sendFit(fit);
      if (fitElement && generation === contentGeneration.current && contentHost.current === hostId && fitElement.isConnected) {
        contentObservation.current = observeDialogContent(fitElement, fit, next => {
          void sendFit(next).catch(e => { if (!cancellationRequested.current) setError(prev => prev?.trim() ? prev : errorText(e)); });
        });
      }
    });
    if (perfProbe) void sending.then(() => perfHook(() => perfSurfaceReady("main", snapshot.sessionId, "dialog-open"))).catch(() => undefined);
    void sending.catch(e => { if (!cancellationRequested.current) setError(prev => prev?.trim() ? prev : errorText(e)); });
  }, [hostId, snapshot]);
  useEffect(() => {
    if (snapshot?.dialogKind !== "arrangementSpacing") return;
    const debounce = setTimeout(() => {
      const requestId = crypto.randomUUID();
      previewRequestId.current = requestId; previewParts.current = undefined;
      clearTimeout(previewTimer.current);
      previewTimer.current = setTimeout(() => { setPreview(undefined); setError("Preview did not arrive. Move the slider to try again."); }, 10000);
      void sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId, type: "action", data: { action: "preview", percent } })
        .catch(e => { if (previewRequestId.current === requestId) { clearTimeout(previewTimer.current); setError(prev => prev?.trim() ? prev : errorText(e)); } });
    }, percent === 100 ? 0 : 120);
    return () => { clearTimeout(debounce); clearTimeout(previewTimer.current); };
  }, [hostId, snapshot, percent]);
  // Cancel send failed and the dialog stays open: replay any receipts that
  // arrived during the flight, then surface the cancel failure unless a
  // replayed receipt already set its own error (an "accepted" replay clears
  // the error, which would also strand CustomColorForm's closing latch).
  const failCancellation = (e: unknown, interrupted: boolean, cancelId?: string) => {
    // A late rejection from a superseded cancel must not clobber its retry.
    // (Lost-reply rejections are filtered at the send catch sites, not here:
    // the cancel deadline also lands here and must still recover a cancel
    // whose accepted receipt arrived but whose window never closed.)
    if (cancelId !== undefined && cancellationRequestId.current !== cancelId) return;
    clearTimeout(cancelTimer.current);
    cancellationRequested.current = false;
    cancellationRequestId.current = undefined;
    const receipts = interruptedReceipts.current;
    interruptedReceipts.current = [];
    for (const receipt of receipts) messageHandler.current?.(receipt, true);
    if (!interrupted || interruptedSendFailed.current) {
      clearTimeout(actionTimer.current);
      actionPending.current = false;
      setBusy(false);
    }
    interruptedSendFailed.current = false;
    if (deadlineFiredDuringCancel.current) {
      deadlineFiredDuringCancel.current = false;
      // The interrupted action is still unacknowledged; give it a fresh
      // deadline rather than leaving it pending with no feedback.
      if (actionPending.current) startAcceptanceDeadline();
    }
    // A replayed receipt may have started a fresh cancellation (clean-export
    // auto-close); its outcome decides the error, not this stale failure.
    if (!cancellationRequested.current) {
      const raw = e instanceof Error ? e.message : String(e);
      const message = raw.trim() ? raw : "Cancel failed";
      setError(prev => prev?.trim() ? prev : message);
    }
  };
  failCancellationRef.current = failCancellation;
  // Every cancel gets its own acknowledgement deadline: without
  // one, a cancel that is never settled latches the dialog forever.
  const startCancelDeadline = (interrupted: boolean) => {
    const cancelId = cancellationRequestId.current;
    clearTimeout(cancelTimer.current);
    cancelTimer.current = setTimeout(() => {
      if (cancellationRequested.current) {
        failCancellation(new Error("The drawing did not acknowledge this action. Close this window to continue; the action was not retried."), interrupted, cancelId);
      }
    }, 30000);
  };
  startCancelDeadlineRef.current = startCancelDeadline;
  const sendAction = (data: Extract<DialogMessage, { type: "action" }>["data"]) => {
    if (!snapshot) return;
    if (snapshot.dialogKind === "pageEnlargement" || snapshot.dialogKind === "pluginTextPrompt" || snapshot.dialogKind === "appHandoff") {
      // Request-bound questions: one answer, no receipt. The owner closes the window when it settles.
      if (actionPending.current) return;
      actionPending.current = true;
      setBusy(true);
      setError(undefined);
      void sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId: crypto.randomUUID(), type: "action", data })
        .catch(e => { actionPending.current = false; setBusy(false); setError(prev => prev?.trim() ? prev : errorText(e)); });
      return;
    }
    clearPreview();
    if (data.action === "cancel" && snapshot.dialogKind === "guidedTour") {
      if (cancellationRequested.current) return;
      cancellationRequested.current = true;
      // A pending "Try it" keeps its receipt slot and deadline; overwriting
      // them would orphan its receipt if this cancel send then fails.
      const interrupted = actionPending.current;
      actionPending.current = true;
      setBusy(true);
      const requestId = crypto.randomUUID();
      cancellationRequestId.current = requestId;
      if (!interrupted) {
        pendingRequestId.current = requestId;
        startAcceptanceDeadline();
      }
      setError(undefined);
      startCancelDeadline(interrupted);
      void sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId, type: "action", data }).catch(e => {
        if (!interrupted && pendingRequestId.current !== requestId) return;
        if (acknowledgedRequestIds.current.has(requestId)) return; // lost reply; receipt proved delivery
        failCancellation(e, interrupted, requestId);
      });
      return;
    }
    if (data.action === "cancel" || data.action === "close") {
      if (cancellationRequested.current) return;
      cancellationRequested.current = true;
      // If an action is still pending, keep its receipt slot and deadline:
      // clearing them orphans the action if this cancel send then fails and
      // the dialog stays open (its receipt would be ignored, form re-enabled
      // over a host-side action that may still settle or close the window).
      const interrupted = actionPending.current;
      if (!interrupted) {
        clearTimeout(actionTimer.current);
        pendingRequestId.current = undefined;
      }
      // Clear any stale error first so a failed send always surfaces as a
      // change; on failure the dialog stays open and must be usable again.
      setError(undefined);
      const requestId = crypto.randomUUID();
      cancellationRequestId.current = requestId;
      startCancelDeadline(interrupted);
      void sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId, type: "action", data })
        .catch(e => { if (!acknowledgedRequestIds.current.has(requestId)) failCancellation(e, interrupted, requestId); });
      return;
    }
    if ((snapshot.dialogKind === "engineInstall" || snapshot.dialogKind === "toolInstall") && data.action === "cancelInstall") {
      void sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId: crypto.randomUUID(), type: "action", data }).catch(e => setError(prev => prev?.trim() ? prev : errorText(e)));
      return;
    }
    if (actionPending.current || cancellationRequested.current) return;
    actionPending.current = true;
    setBusy(true);
    setError(undefined); setNotice(undefined);
    const requestId = crypto.randomUUID();
    pendingRequestId.current = requestId;
    if (perfProbe) {
      if (data.action === "export") perfHook(() => perfProbe?.expectCompletion("export-written", requestId));
      else if (data.action === "apply") perfHook(() => perfProbe?.expectCompletion("document-commit", requestId));
    }
    startAcceptanceDeadline();
    void sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId, type: "action", data }).catch(e => {
      // A late rejection for a superseded action (its receipt already
      // settled it and a newer action owns the slot) must not clobber the
      // newer action's busy/error state.
      if (pendingRequestId.current !== requestId) return;
      // A receipt already proved delivery; this rejection is a lost reply
      // and must not unlock the form or surface over the receipt's state.
      if (acknowledgedRequestIds.current.has(requestId)) return;
      // No receipt will arrive for this action; if the interrupting cancel
      // also fails, failCancellation must release busy instead of waiting.
      if (cancellationRequested.current) { interruptedSendFailed.current = true; return; }
      clearTimeout(actionTimer.current); actionPending.current = false; setBusy(false); setError(prev => prev?.trim() ? prev : errorText(e));
    });
  };
  if (!snapshot) return <p role="status">{error ?? "Opening dialog…"}</p>;
  if (snapshot.dialogKind === "appHandoff") return <AppHandoffForm key={snapshot.sessionId} snapshot={snapshot.data}
    onReady={reportReady} onAction={sendAction} busy={busy} error={error} />;
  if (snapshot.dialogKind === "pageEnlargement") return <Suspense fallback={<p role="status">Opening dialog…</p>}>
    <PageEnlargementForm onReady={reportReady} busy={busy} error={error}
      onKeep={() => sendAction({ action: "cancel" })} onEnlarge={() => sendAction({ action: "enlarge" })} />
  </Suspense>;
  if (snapshot.dialogKind === "pluginTextPrompt") return <Suspense fallback={<p role="status">Opening dialog…</p>}>
    <PluginTextPromptForm key={snapshot.sessionId} data={snapshot.data} onReady={reportReady} busy={busy} error={error}
      onCancel={() => sendAction({ action: "cancel" })} onSubmit={value => sendAction({ action: "submit", value })} />
  </Suspense>;
  if (snapshot.dialogKind === "atomProblem") return <AtomProblemForm data={snapshot.data} busy={busy} error={error} onReady={reportReady}
    onAction={action => sendAction({ action, targetVersion: snapshot.data.targetVersion })} onClose={() => sendAction({ action: "cancel" })} />;
  if (snapshot.dialogKind === "about") return <Suspense fallback={<p role="status">Opening About ChemDraft…</p>}>
    <AboutWindow {...snapshot.data} onReady={reportReady} error={error} onClose={() => sendAction({ action: "cancel" })}
      onCopy={() => sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId: crypto.randomUUID(), type: "action", data: { action: "copyVersion" } })} />
  </Suspense>;
  if (snapshot.dialogKind === "guidedTour") return <Suspense fallback={<p>Opening tour…</p>}>
    <TourForm plugins={snapshot.data.plugins} bondKeys={snapshot.data.bondKeys} onReady={reportReady} busy={busy} error={error}
      onAction={action => {
        if (action.action !== "openGuide") { sendAction(action); return; }
        // Rust opens the guide in the system browser. It is not a pending action and never reaches the owner.
        setError(undefined);
        void sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId: crypto.randomUUID(), type: "action", data: action })
          .catch(e => setError(prev => prev?.trim() ? prev : errorText(e)));
      }} />
  </Suspense>;
  if (snapshot.dialogKind === "vibeCodeGuide") return <Suspense fallback={<p>Opening guide…</p>}><VibeCodeGuideForm onReady={reportReady} onAction={action => sendAction({ action })} /></Suspense>;
  if (snapshot.dialogKind === "structureTemplates") return <Suspense fallback={<p role="status">Opening Templates…</p>}>
    <StructureTemplatePicker {...snapshot.data} busy={busy} error={error} onReady={reportReady}
      onInsert={templateId => sendAction({ action: "insert", templateId })} onClose={() => sendAction({ action: "cancel" })} />
  </Suspense>;
  if (snapshot.dialogKind === "reactionConditions" && conditions) return <ReactionConditionsForm title={snapshot.data.title} onReady={reportReady}
    draft={conditions} onChange={setConditions} busy={busy} error={error} onCancel={() => sendAction({ action: "cancel" })}
    onSave={() => sendAction({ action: "apply", draft: conditions })} />;
  if (snapshot.dialogKind === "arrangementSpacing") return <ArrangementSpacingForm onReady={reportReady} {...snapshot.data} percent={percent}
    preview={preview} busy={busy} error={error} onChange={value => {
      previewRequestId.current = undefined; previewParts.current = undefined;
      setPreview(undefined); setError(undefined); setPercent(value);
    }} onCancel={() => sendAction({ action: "cancel" })} onSave={() => sendAction({ action: "apply", percent })} />;
  const renderPreview = (options: ExportOptions, signal?: AbortSignal): Promise<ExportPreviewResult> => {
    clearPreview();
    if (!previewEnabledRef.current || signal?.aborted || !snapshot || actionPending.current || cancellationRequested.current) return Promise.reject(new Error("Preview unavailable"));
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (previewPending.current?.id === requestId) { const pending = previewPending.current; previewPending.current = undefined; pending.reject(new Error("Preview timed out")); } }, 30000);
      const abort = () => { if (previewPending.current?.id === requestId) clearPreview(); };
      signal?.addEventListener("abort", abort, { once: true });
      const cleanup = () => { signal?.removeEventListener("abort", abort); clearTimeout(timer); };
      previewPending.current = { id: requestId, resolve: value => { cleanup(); resolve(value); }, reject: error => { cleanup(); reject(error); }, timer };
      void sendDialogMessage(hostId, { ...dialogEnvelope(snapshot), requestId, type: "action", data: { action: "preview", options } }).catch(error => {
        if (previewPending.current?.id === requestId) { const pending = previewPending.current; previewPending.current = undefined; pending.reject(error); }
      });
    });
  };
  if (snapshot?.dialogKind === "export" && exportDraft) return <Suspense fallback={<p role="status">Opening Export…</p>}><ExportForm frame={frame} renderPreview={renderPreview} title={snapshot.data.title} onReady={reportReady}
    state={{ ...exportDraft, busy }} onChange={draft => { setExportDraft(draft); setExported(false); }} error={error} notice={notice} completed={exported}
    onCancel={() => sendAction({ action: "cancel" })}
    onChooseDestination={() => sendAction({ action: "chooseDestination", options: exportOptions(exportDraft) })}
    onSubmit={() => sendAction({ action: "export", options: exportOptions(exportDraft) })} /></Suspense>;
  if (snapshot?.dialogKind === "customColor") return <Suspense fallback={<p role="status">Opening Custom Color…</p>}><CustomColorForm key={snapshot.sessionId} initial={snapshot.data}
    busy={busy} error={error} onReady={reportReady} onCancel={() => sendAction({ action: "cancel" })}
    onClear={() => sendAction({ action: "clear" })} onSubmit={hex => sendAction({ action: "apply", hex })} /></Suspense>;
  if (snapshot?.dialogKind === "insertTable") return <InsertTableForm key={snapshot.sessionId} title={snapshot.data.title} initial={snapshot.data}
    busy={busy} error={error} onReady={reportReady} onCancel={() => sendAction({ action: "cancel" })}
    onSubmit={options => sendAction({ action: "apply", ...options })} />;
  if (snapshot?.dialogKind === "engineInstall") return <EngineInstallForm onReady={reportReady} snapshot={snapshot.data} onAction={action => sendAction({ action })} busy={busy} error={error} />;
  if (snapshot?.dialogKind === "toolInstall") return <ToolInstallForm onReady={reportReady} snapshot={snapshot.data} onAction={action => sendAction({ action })} busy={busy} error={error} />;
  if (!snapshot || snapshot.dialogKind !== "pageSize" || !draft) return <p role="status">{error ?? "Opening dialog…"}</p>;
  return <PageSizeForm onReady={reportReady} title={snapshot.data.title} state={draft} onChange={setDraft} busy={busy} error={error}
    onCancel={() => sendAction({ action: "cancel" })} onApply={size => sendAction({ action: "apply", ...size })} />;
}
