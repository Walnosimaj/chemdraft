import { applyPatch, createEmptyDocument, type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { PluginApiVersion, type PluginCommandContext, type ProposedDocumentPatch } from "@chemdraft/plugin-api";
import { describe, expect, it, vi } from "vitest";
import { isLabelEditWriteRefusal, isStaleWriteFailure, LABEL_EDIT_WRITE_REFUSAL_REASON, LabelEditWriteRefusal, PluginHost,
  PluginHostError, PluginPermissionError, RequestWriteError, type PluginPatchApplicationRequest, type RequestHistory } from "./index";

// While the user types an atom label, every document write from code the user is not typing into is
// refused at once by the host's one admission check (`admitDocumentWrite`), before it reads, plans or
// verifies anything, and nothing is queued. Each path checks again where it commits, and a write that a
// late label edit ended with a stale-document or verification failure is reported as the typed refusal
// (`labelEditWriteFailure`); every other failure keeps its own message and type.

const timestamp = "2026-12-11T07:15:00.000Z";
const REFUSAL = "Label Writer: finish or cancel the label you are typing, then try again.";
const caption = (id: string): TextObject => ({ id, type: "text", x: 100, y: 100, width: 80, height: 20, rotation: 0,
  style: {}, text: id, spans: [] });

function fixture() {
  const labelEdit = { open: false };
  let document: ChemDraftDocument = createEmptyDocument({ now: timestamp, title: "Labels" });
  const pageId = document.pages[0]!.id;
  const insertion = (id: string): ProposedDocumentPatch => ({ reason: "Insert", patch: { op: "addObject", pageId, object: caption(id) } });
  const getActiveDocument = vi.fn(async () => document);
  const refused = vi.fn((_message: string) => {});
  const applyDocumentPatch = vi.fn(async (request: PluginPatchApplicationRequest) => {
    request.admit?.();
    document = applyPatch(document, request.patch.patch, { now: timestamp });
    request.onCommitted?.(document);
    return { applied: true as const, objectIds: request.patch.patch.op === "addObject" ? [request.patch.patch.object.id] : [] };
  });
  const read = vi.fn(() => document);
  const history = {
    check: vi.fn(() => {}),
    verify: vi.fn<RequestHistory["verify"]>(async (_before, draft) => draft),
    run: vi.fn(<T,>(apply: () => T) => Promise.resolve().then(apply)),
    write: vi.fn<RequestHistory["write"]>((after, _touched, guard) => { guard(after); document = after; })
  };
  const selection = () => ({ objectIds: [], molecules: [] });
  const host = new PluginHost({
    now: () => timestamp, getActiveDocument, applyDocumentPatch, getActiveDocumentKey: () => "doc",
    getSelection: selection, getRequestSelection: selection,
    captureRequestDocument: () => ({ key: "doc", read }), openRequestHistory: () => history as RequestHistory,
    atomLabelEditBlocksWrite: () => labelEdit.open, onWriteRefused: refused
  });
  const handlers: Record<string, (context: PluginCommandContext) => unknown> = {};
  host.registerPlugin({
    id: "org.test.labelWriter", name: "Label Writer", version: "0.0.1", apiVersion: `^${PluginApiVersion}`, entry: "dist/plugin.js",
    permissions: ["document.read", "selection.read", "document.write", "document.proposePatch", "chemistry.compute"],
    contributes: { commands: ["direct", "request", "propose"].map(id => ({ id: `plugin.labelWriter.${id}`, title: id })) }
  }, { commandHandlers: {
    "plugin.labelWriter.direct": context => handlers.direct!(context),
    "plugin.labelWriter.request": context => handlers.request!(context),
    "plugin.labelWriter.propose": context => handlers.propose!(context)
  } });
  return { host, labelEdit, insertion, getActiveDocument, applyDocumentPatch, read, history, refused, handlers,
    document: () => document };
}

describe("document writes while an atom label is being typed", () => {
  it("refuses documents.applyPatch at once, before reading the document or checking scope and hydrogen counts", async () => {
    const f = fixture();
    f.handlers.direct = context => context.documents.applyPatch!(f.insertion("note"));
    f.labelEdit.open = true;
    const before = f.document();
    const readsBefore = f.getActiveDocument.mock.calls.length;
    const failure = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LabelEditWriteRefusal);
    expect((failure as Error).message).toBe(REFUSAL);
    expect(f.refused).toHaveBeenCalledWith(REFUSAL);
    // The scope and hydrogen-count checks run on the document this read returns: it never happened.
    expect(f.getActiveDocument.mock.calls.length - readsBefore).toBe(0);
    expect(f.applyDocumentPatch).not.toHaveBeenCalled();
    expect(f.document()).toBe(before);

    // After Enter or Escape, the same write lands.
    f.labelEdit.open = false;
    await expect(f.host.invokeCommand("plugin.labelWriter.direct")).resolves.toEqual({ applied: true, objectIds: ["note"] });
    expect(f.document().pages[0]!.objects.map(object => object.id)).toEqual(["note"]);
  });

  it("refuses a direct write whose document read waited while a label edit opened, before checking it", async () => {
    const f = fixture();
    let armed = false;
    f.getActiveDocument.mockImplementation(async () => {
      if (armed) f.labelEdit.open = true;
      return f.document();
    });
    f.handlers.direct = context => { armed = true; return context.documents.applyPatch!(f.insertion("note")); };
    const before = f.document();
    const failure = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect((failure as Error).message).toBe(REFUSAL);
    expect(f.applyDocumentPatch).not.toHaveBeenCalled();
    expect(f.document()).toBe(before);
  });

  it("refuses a direct write at the embedder's commit point when a label edit opened while it was prepared", async () => {
    const f = fixture();
    f.handlers.direct = context => context.documents.applyPatch!(f.insertion("note"));
    // The embedder prepares asynchronously (the desktop refreshes chemistry), then admits at its commit.
    const prepare = f.applyDocumentPatch.getMockImplementation()!;
    f.applyDocumentPatch.mockImplementationOnce(async request => {
      await Promise.resolve();
      f.labelEdit.open = true;
      return prepare(request);
    });
    const before = f.document();
    const failure = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect((failure as Error).message).toBe(REFUSAL);
    expect(f.document()).toBe(before);
  });

  it("refuses a request write with a visible busy refusal, before revision checks and verification", async () => {
    const f = fixture();
    const results: unknown[] = [];
    f.handlers.request = async context => {
      const begun = await context.requests!.begin({ label: "Caption" });
      if (!begun.ok) throw new Error(begun.error.message);
      const { requestId } = begun.value;
      const write = () => context.documents.applyRequestPatch!({ requestId, patch: f.insertion("request_note").patch as never });
      f.labelEdit.open = true;
      results.push(await write());
      results.push({ check: f.history.check.mock.calls.length, verify: f.history.verify.mock.calls.length,
        run: f.history.run.mock.calls.length, write: f.history.write.mock.calls.length });
      f.labelEdit.open = false;
      results.push(await write());
      await context.requests!.end({ requestId });
    };
    const before = f.document();
    await f.host.invokeCommand("plugin.labelWriter.request");
    expect(results[0]).toEqual({ ok: false, error: expect.objectContaining({ code: "busy", message: REFUSAL, reason: LABEL_EDIT_WRITE_REFUSAL_REASON }) });
    // No continuity check (the revision check runs right after it, on the same read), no verification,
    // no gate, no history write.
    expect(results[1]).toEqual({ check: 0, verify: 0, run: 0, write: 0 });
    expect(f.refused).toHaveBeenCalledWith(REFUSAL);
    expect(results[2]).toMatchObject({ ok: true });
    expect(f.history.verify).toHaveBeenCalledOnce();
    expect(before.pages[0]!.objects).toEqual([]);
    expect(f.document().pages[0]!.objects.map(object => object.id)).toEqual(["request_note"]);
  });

  it("refuses a request write at its commit point when a label edit opened during verification", async () => {
    const f = fixture();
    let result: unknown;
    f.history.verify.mockImplementationOnce(async (_before, draft) => { f.labelEdit.open = true; return draft; });
    f.handlers.request = async context => {
      const begun = await context.requests!.begin({ label: "Caption" });
      if (!begun.ok) throw new Error(begun.error.message);
      result = await context.documents.applyRequestPatch!({ requestId: begun.value.requestId, patch: f.insertion("late").patch as never });
    };
    const before = f.document();
    await f.host.invokeCommand("plugin.labelWriter.request");
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ code: "busy", message: REFUSAL, reason: LABEL_EDIT_WRITE_REFUSAL_REASON }) });
    expect(f.history.write).not.toHaveBeenCalled();
    expect(f.document()).toBe(before);
  });

  it("refuses accepting a proposal while a label is typed and keeps it pending; accepted after, it lands", async () => {
    const f = fixture();
    f.handlers.propose = context => context.documents.proposePatch(f.insertion("proposed"));
    const { id } = await f.host.invokeCommand("plugin.labelWriter.propose") as { id: string };
    f.labelEdit.open = true;
    const before = f.document();
    expect(() => f.host.acceptProposedPatch(id, before)).toThrow(REFUSAL);
    expect(f.host.listProposedPatches("pending").map(proposal => proposal.id)).toEqual([id]);
    f.labelEdit.open = false;
    const accepted = f.host.acceptProposedPatch(id, before);
    expect(accepted.pages[0]!.objects.map(object => object.id)).toEqual(["proposed"]);
    expect(f.host.listProposedPatches("pending")).toEqual([]);
  });

  it("reports a direct write ended by a stale-document error after a label edit opened as the label refusal", async () => {
    const f = fixture();
    f.handlers.direct = context => context.documents.applyPatch!(f.insertion("note"));
    // The embedder found the drawing changed under its preparation (the label's draft), before its commit point.
    const stale = "The drawing changed while refreshing stored chemistry. Try the plugin command again.";
    f.applyDocumentPatch.mockImplementationOnce(async () => {
      await Promise.resolve();
      f.labelEdit.open = true;
      throw new RequestWriteError("stale", stale);
    });
    const before = f.document();
    const failure = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LabelEditWriteRefusal);
    expect((failure as Error).message).toBe(REFUSAL);
    expect(f.refused).toHaveBeenCalledWith(REFUSAL);
    expect(f.document()).toBe(before);

    // With no label edit open, the same failure is reported as it is.
    f.labelEdit.open = false;
    f.refused.mockClear();
    f.applyDocumentPatch.mockImplementationOnce(async () => { throw new RequestWriteError("stale", stale); });
    const generic = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(generic).not.toBeInstanceOf(LabelEditWriteRefusal);
    expect((generic as Error).message).toBe(stale);
    expect(f.refused).not.toHaveBeenCalled();
  });

  it("reports a direct write ended by a verification recheck after a label edit opened as the label refusal", async () => {
    const f = fixture();
    f.handlers.direct = context => context.documents.applyPatch!(f.insertion("note"));
    f.applyDocumentPatch.mockImplementationOnce(async () => {
      await Promise.resolve();
      f.labelEdit.open = true;
      throw new RequestWriteError("stale", 'Molecule "m1" changed during verification.');
    });
    const failure = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LabelEditWriteRefusal);
    expect((failure as Error).message).toBe(REFUSAL);
  });

  it("passes every failure that is not stale through unchanged, even while a label edit is open", async () => {
    class ChemistryRefusal extends Error {
      readonly reason = "the hydrogen count cannot be represented";
      constructor() { super("Plugin write refused: the hydrogen count cannot be represented."); this.name = "ChemistryRefusal"; }
    }
    const timeout = new Error("Assistant tool add_text timed out after 10 ms.");
    timeout.name = "TimeoutError";
    const failures: unknown[] = [
      new ChemistryRefusal(),
      new RequestWriteError("chemistry", "The structure changed its canonical SMILES.", { reason: "hydrogen_count_unrepresentable" }),
      new PluginHostError("Refused: unrepresentable hydrogen count.", { reason: "hydrogen_count_unrepresentable" }),
      new PluginPermissionError('Plugin "org.test.labelWriter" lacks "document.write".'),
      new RequestWriteError("permission", 'The request requires "document.write".'),
      timeout,
      new RequestWriteError("limit", "The write timed out."),
      new RequestWriteError("cancelled", "The write was canceled."),
      Object.assign(new Error("The operation was aborted."), { name: "AbortError" }),
      new RequestWriteError("busy", "Another write is in progress."),
      new Error("The plugin's own failure."),
      // Stale-shaped text without the typed code is not a stale failure.
      new Error("The drawing changed while refreshing stored chemistry. Try the plugin command again.")
    ];
    for (const error of failures) {
      const f = fixture();
      f.handlers.direct = context => context.documents.applyPatch!(f.insertion("note"));
      f.applyDocumentPatch.mockImplementationOnce(async () => {
        await Promise.resolve();
        f.labelEdit.open = true;
        throw error;
      });
      const failure = await f.host.invokeCommand("plugin.labelWriter.direct").catch((caught: unknown) => caught);
      // The same error: its message, type, code and reason.
      expect(failure).toBe(error);
      expect(f.refused).not.toHaveBeenCalled();
      // The mapping itself, called by the legacy assistant and the accepted proposal.
      expect(f.host.labelEditWriteFailure("Label Writer", error)).toBe(error);
      expect(isStaleWriteFailure(error)).toBe(false);
    }
  });

  it("maps a stale failure only while the label edit is open; the final check's own refusal stays itself", () => {
    const f = fixture();
    const stale = new RequestWriteError("stale", "The drawing changed or is busy; accept the proposal again.");
    expect(isStaleWriteFailure(stale)).toBe(true);
    expect(f.host.labelEditWriteFailure("Label Writer", stale)).toBe(stale);
    expect(f.refused).not.toHaveBeenCalled();
    f.labelEdit.open = true;
    const mapped = f.host.labelEditWriteFailure("Label Writer", stale);
    expect(mapped).toBeInstanceOf(LabelEditWriteRefusal);
    expect(mapped).toMatchObject({ code: "busy", reason: LABEL_EDIT_WRITE_REFUSAL_REASON, message: REFUSAL });
    const refusal = new LabelEditWriteRefusal("Label Writer");
    expect(isStaleWriteFailure(refusal)).toBe(false);
    expect(f.host.labelEditWriteFailure("Label Writer", refusal)).toBe(refusal);
  });

  it("tells a plugin calling applyPatch outside its own command so, even while a label is typed", async () => {
    const f = fixture();
    let retained: PluginCommandContext["documents"]["applyPatch"];
    f.handlers.direct = context => { retained = context.documents.applyPatch; };
    await f.host.invokeCommand("plugin.labelWriter.direct");
    f.labelEdit.open = true;
    const failure = await retained!(f.insertion("late")).catch((error: unknown) => error);
    expect((failure as Error).message).toMatch(/only while one of its own commands is executing/);
    expect(failure).not.toBeInstanceOf(LabelEditWriteRefusal);
    expect(f.refused).not.toHaveBeenCalled();
  });

  it("keeps a command's failure typed when the refusal crossed a boundary that kept only its code", async () => {
    const f = fixture();
    // A worker plugin's command failure carries the capability error's code ("busy"), not its reason.
    f.handlers.direct = async context => {
      try { await context.documents.applyPatch!(f.insertion("note")); } catch (error) {
        throw Object.assign(new Error((error as Error).message), { code: (error as { code: string }).code });
      }
    };
    f.labelEdit.open = true;
    const failure = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LabelEditWriteRefusal);
    expect(isLabelEditWriteRefusal(failure)).toBe(true);

    // A "busy" failure of a command whose write was never refused stays what it was.
    f.labelEdit.open = false;
    f.handlers.direct = () => { throw Object.assign(new Error("Busy elsewhere."), { code: "busy" }); };
    const other = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(other).not.toBeInstanceOf(LabelEditWriteRefusal);
    expect(isLabelEditWriteRefusal(other)).toBe(false);
  });

  it("maps a command's failure only to the refusal of the write that was refused, and forgets it when the command ends", async () => {
    const f = fixture();
    const busy = (message: string) => Object.assign(new Error(message), { code: "busy" });
    // Same command: the refused write is caught, a later write fails another way, and the command fails with that.
    f.handlers.direct = async context => {
      f.labelEdit.open = true;
      await context.documents.applyPatch!(f.insertion("first")).catch(() => undefined);
      f.labelEdit.open = false;
      f.applyDocumentPatch.mockImplementationOnce(async () => { throw new RequestWriteError("busy", "The drawing is being edited."); });
      try { await context.documents.applyPatch!(f.insertion("second")); } catch (error) {
        throw busy((error as Error).message);
      }
    };
    const later = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(later).not.toBeInstanceOf(LabelEditWriteRefusal);
    expect((later as Error).message).toBe("The drawing is being edited.");

    // Same command: the refused write is caught, then the command fails with its own "busy" error.
    f.handlers.direct = async context => {
      f.labelEdit.open = true;
      await context.documents.applyPatch!(f.insertion("first")).catch(() => undefined);
      f.labelEdit.open = false;
      throw busy("Busy elsewhere.");
    };
    const own = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(own).not.toBeInstanceOf(LabelEditWriteRefusal);
    expect((own as Error).message).toBe("Busy elsewhere.");

    // A refused command, then a new command failing with an unrelated "busy" error, even one with the refusal's text.
    f.handlers.direct = async context => {
      f.labelEdit.open = true;
      try { await context.documents.applyPatch!(f.insertion("first")); } catch (error) {
        throw busy((error as Error).message);
      }
    };
    expect(await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error)).toBeInstanceOf(LabelEditWriteRefusal);
    f.labelEdit.open = false;
    for (const message of ["Busy elsewhere.", REFUSAL]) {
      f.handlers.direct = () => { throw busy(message); };
      const unrelated = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
      expect(unrelated).not.toBeInstanceOf(LabelEditWriteRefusal);
      expect(isLabelEditWriteRefusal(unrelated)).toBe(false);
    }

    // Canceled after its write was refused: the next command's "busy" failure is its own.
    const abort = new AbortController();
    f.handlers.direct = async context => {
      f.labelEdit.open = true;
      await context.documents.applyPatch!(f.insertion("first")).catch(() => undefined);
      abort.abort();
      throw busy(REFUSAL);
    };
    await f.host.invokeCommand("plugin.labelWriter.direct", { signal: abort.signal }).catch(() => undefined);
    f.labelEdit.open = false;
    f.handlers.direct = () => { throw busy(REFUSAL); };
    const next = await f.host.invokeCommand("plugin.labelWriter.direct").catch((error: unknown) => error);
    expect(next).not.toBeInstanceOf(LabelEditWriteRefusal);
  });

  it("tells a label refusal apart by its typed fields, never by its text", () => {
    const refusal = new LabelEditWriteRefusal("Label Writer");
    expect(refusal).toMatchObject({ code: "busy", reason: LABEL_EDIT_WRITE_REFUSAL_REASON, message: REFUSAL });
    expect(isLabelEditWriteRefusal(refusal)).toBe(true);
    // A request result's error, a worker payload, a tool result's structured content.
    expect(isLabelEditWriteRefusal({ code: "busy", message: "anything", reason: LABEL_EDIT_WRITE_REFUSAL_REASON })).toBe(true);
    expect(isLabelEditWriteRefusal(new RequestWriteError("busy", "anything", { reason: LABEL_EDIT_WRITE_REFUSAL_REASON }))).toBe(true);
    // The message alone, or the code alone, is not one.
    expect(isLabelEditWriteRefusal(new RequestWriteError("busy", REFUSAL))).toBe(false);
    expect(isLabelEditWriteRefusal(new Error(REFUSAL))).toBe(false);
    expect(isLabelEditWriteRefusal({ code: "stale", reason: LABEL_EDIT_WRITE_REFUSAL_REASON })).toBe(false);
    expect(isLabelEditWriteRefusal(undefined)).toBe(false);
  });
});
