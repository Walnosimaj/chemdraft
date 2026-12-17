import { applyPatch, createEmptyDocument, type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { AssistantCapabilityPermissions, PluginApiVersion, type PluginCommandContext, type ProposedDocumentPatch } from "@chemdraft/plugin-api";
import { describe, expect, it, vi } from "vitest";
import { PluginHost, type DocumentWriteBase, type PluginHostAssistant, type PluginPatchApplicationRequest, type RequestHistory } from "./index";

// Every write carries the base it was built from (`DocumentWriteBase`): the version of the tab's log of the
// user's own edits as the plugin FIRST read the document since its command or request began, or, when it read
// nothing, as the write is issued. A later read never moves it, so an edit the user committed between the
// plugin's read and its write (a drag released meanwhile) is still caught at the commit.

const timestamp = "2026-12-11T15:00:00.000Z";
const caption = (id: string): TextObject => ({ id, type: "text", x: 100, y: 100, width: 80, height: 20, rotation: 0,
  style: {}, text: id, spans: [] });

function fixture(assistant?: PluginHostAssistant) {
  let document: ChemDraftDocument = createEmptyDocument({ now: timestamp, title: "Bases" });
  const pageId = document.pages[0]!.id;
  const insertion = (id: string): ProposedDocumentPatch => ({ reason: "Insert", patch: { op: "addObject", pageId, object: caption(id) } });
  /** How many edits the user has committed on the tab: each one moves the base of a write that reads now. */
  const log = { version: 0, activeKey: "doc" };
  const applied: (DocumentWriteBase | undefined)[] = [];
  const applyDocumentPatch = vi.fn(async (request: PluginPatchApplicationRequest) => {
    applied.push(request.base);
    document = applyPatch(document, request.patch.patch, { now: timestamp });
    request.onCommitted?.(document);
    return { applied: true as const, objectIds: request.patch.patch.op === "addObject" ? [request.patch.patch.object.id] : [] };
  });
  const written: (DocumentWriteBase | undefined)[] = [];
  const history = {
    check: vi.fn(() => {}),
    verify: vi.fn<RequestHistory["verify"]>(async (_before, draft) => draft),
    run: vi.fn(<T,>(apply: () => T) => Promise.resolve().then(apply)),
    write: vi.fn<RequestHistory["write"]>((after, _touched, guard, base) => { written.push(base); guard(after); document = after; })
  };
  const selection = () => ({ objectIds: [], molecules: [] });
  const host = new PluginHost({
    now: () => timestamp, getActiveDocument: async () => document, applyDocumentPatch, getActiveDocumentKey: () => log.activeKey,
    getSelection: selection, getRequestSelection: selection,
    captureRequestDocument: () => ({ key: "doc", read: () => document, writeBase: () => ({ tabId: "tab", version: log.version }) }),
    openRequestHistory: () => history as RequestHistory,
    ...(assistant ? { assistant } : {})
  });
  const handlers: Record<string, (context: PluginCommandContext) => unknown> = {};
  host.registerPlugin({
    id: "org.test.baseWriter", name: "Base Writer", version: "0.0.1", apiVersion: `^${PluginApiVersion}`, entry: "dist/plugin.js",
    permissions: [...new Set(["document.read", "selection.read", "document.write", "chemistry.compute",
      ...(assistant ? AssistantCapabilityPermissions : [])] as const)],
    contributes: { commands: [{ id: "plugin.baseWriter.run", title: "Run" }] }
  }, { commandHandlers: { "plugin.baseWriter.run": context => handlers.run!(context) } });
  return { host, log, insertion, applied, written, handlers, run: () => host.invokeCommand("plugin.baseWriter.run") };
}

const at = (version: number): DocumentWriteBase => ({ tabId: "tab", version });

describe("the base a plugin command's write carries", () => {
  it("is the command's first read of the document; later edits and reads do not move it", async () => {
    const f = fixture();
    f.log.version = 1;
    f.handlers.run = async context => {
      await context.documents.getActiveDocument();
      f.log.version = 3; // The user drags and releases while the plugin works.
      await context.documents.getActiveDocument();
      return context.documents.applyPatch!(f.insertion("note"));
    };
    await f.run();
    expect(f.applied).toEqual([at(1)]);
  });

  it("counts a selection read as a read", async () => {
    const f = fixture();
    f.log.version = 2;
    f.handlers.run = async context => {
      await context.selection!.getSelection();
      f.log.version = 4;
      return context.documents.applyPatch!(f.insertion("note"));
    };
    await f.run();
    expect(f.applied).toEqual([at(2)]);
  });

  it("is the document as the write is issued when the command read nothing", async () => {
    const f = fixture();
    f.handlers.run = async context => {
      f.log.version = 5;
      return context.documents.applyPatch!(f.insertion("note"));
    };
    await f.run();
    expect(f.applied).toEqual([at(5)]);
  });

  it("ignores a read made while another document is active: that read says nothing about this one", async () => {
    const f = fixture();
    f.handlers.run = async context => {
      f.log.activeKey = "other";
      await context.documents.getActiveDocument();
      f.log.activeKey = "doc";
      f.log.version = 2;
      return context.documents.applyPatch!(f.insertion("note"));
    };
    await f.run();
    expect(f.applied).toEqual([at(2)]);
  });
});

describe("the base a request-bound write carries", () => {
  it("is the request's first read (requests.getContext), however long it works before writing", async () => {
    const f = fixture();
    f.handlers.run = async context => {
      const begun = await context.requests!.begin({ label: "Caption" });
      if (!begun.ok) throw new Error(begun.error.message);
      const { requestId } = begun.value;
      f.log.version = 1;
      const read = await context.requests!.getContext({ requestId });
      if (!read.ok) throw new Error(read.error.message);
      f.log.version = 4;
      const page = await context.documents.readRequest!({ requestId, pageId: read.value.pages[0]!.pageId });
      expect(page.ok).toBe(true);
      f.log.version = 6;
      expect(await context.documents.applyRequestPatch!({ requestId, patch: f.insertion("a").patch as never })).toMatchObject({ ok: true });
      await context.requests!.end({ requestId });
    };
    await f.run();
    expect(f.written).toEqual([at(1)]);
  });

  it("keeps the command's own read before Send, and is the document as issued when nothing was read", async () => {
    const f = fixture();
    f.handlers.run = async context => {
      f.log.version = 2;
      await context.documents.getActiveDocument();
      const begun = await context.requests!.begin({ label: "Caption" });
      if (!begun.ok) throw new Error(begun.error.message);
      f.log.version = 7;
      expect(await context.documents.applyRequestPatch!({ requestId: begun.value.requestId, patch: f.insertion("a").patch as never }))
        .toMatchObject({ ok: true });
      await context.requests!.end({ requestId: begun.value.requestId });
    };
    await f.run();
    expect(f.written).toEqual([at(2)]);

    const g = fixture();
    g.handlers.run = async context => {
      const begun = await context.requests!.begin({ label: "Caption" });
      if (!begun.ok) throw new Error(begun.error.message);
      g.log.version = 3;
      expect(await context.documents.applyRequestPatch!({ requestId: begun.value.requestId, patch: g.insertion("a").patch as never }))
        .toMatchObject({ ok: true });
      await context.requests!.end({ requestId: begun.value.requestId });
    };
    await g.run();
    expect(g.written).toEqual([at(3)]);
  });
});

describe("the base a legacy assistant request starts from", () => {
  it("hands beginRequest the Send command's first read, read when the assistant needs it", async () => {
    const beginRequest = vi.fn<PluginHostAssistant["beginRequest"]>(async () => ({ requestId: "request" }));
    const assistant: PluginHostAssistant = { listTools: vi.fn(async () => []), callTool: vi.fn(async () => ({ content: [] })), beginRequest,
      endRequest: vi.fn(async () => ({ touchedIds: [], summary: "done", split: false })),
      createToolSession: vi.fn(async () => ({ sessionId: "session", serverName: "chemdraft" as const, tools: [] })),
      closeToolSession: vi.fn(async () => {}), closeAllForPlugin: vi.fn() };
    const f = fixture(assistant);
    f.handlers.run = async context => {
      f.log.version = 2;
      await context.documents.getActiveDocument();
      f.log.version = 5;
      await context.assistant!.beginRequest({ prompt: "Edit" });
    };
    await f.run();
    const plugin = beginRequest.mock.calls[0]![0];
    expect(plugin.readBase?.()).toEqual(at(2));
  });
});
