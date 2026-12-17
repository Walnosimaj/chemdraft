// @vitest-environment jsdom
// The file, history and restore rows of the electron-mark producer contract (1.2.5 stage 1, package
// M-01c5). The registry in testSupport/electronMarkContracts.ts (ELECTRON_MARK_PRODUCERS) names each
// row; this suite supplies the mounted callbacks for exactly eleven of its mounted entries (save-open,
// first-commit, cancel, undo, redo, export, live-preview, initial-document, tab-restore,
// session-restore and refused-restore) and runs each at 0°, 37°, 90° and 180° on injected macOS and
// Windows platforms, every run in a freshly mounted window. A callback closes over the tab and page it
// mounts; it receives only the angle and a fresh fixture.
//
// Every driver returns the result kind its producer is: an opened, restored or mounted drawing is an
// admission, Save and Export are payloads, a held provisional bond is a preview, a canceled or refused
// gesture is a refusal, and Undo, Redo and the first commit of an opened tab are edits. Where a row's
// declared checks read a second declared kind (save-open's reopened tab, cancel's painted frame,
// refused-restore's opened file), that observation is recorded from the same mount and validated the
// same way (`expectDeclaredObservation`).
//
// The harness (an empty MainWindow with the agent bridge, a native file opened after mount through the
// `openDocumentText` hash payload, the full agent snapshot, desktop Save captured at `writeTextFile`,
// the CDXML export captured at its browser download, startup session restore and the Cut event driver)
// is recreated here in full; no suite is imported for fixtures. Chemistry is read back by the real
// RDKit from molfiles regenerated from the document each operation produced.
//
// Stage 4 handoff (no production change now): see STAGE_4_REGISTRATION at the end of this file.
import { posix as posixPath, win32 as win32Path } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  applyPatch, applyPatches, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject,
  type MoleculeObject, type TextObject
} from "@chemdraft/chem-core";
import { ChemDraftObjectTags, decodeBase64UrlUtf8 } from "@chemdraft/cdx-compat";
// The parser belongs to cdx-compat, not the desktop app; this path follows per-package module folders.
import { XMLParser } from "../../../packages/cdx-compat/node_modules/fast-xml-parser";
import { cdxElementFromOrderedTree, type CdxElement } from "../../../packages/cdx-compat/src/cdxBinary";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles, phase4Timestamp } from "@chemdraft/document-workflow-core";
import type { ExportResult } from "@chemdraft/export-engine";
import { testMoleculeFromSmiles } from "@chemdraft/layout-engine/testing";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import type { KeyboardEventLike, ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { electronMarkDrawing, storedMarkView } from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";
import { MainWindow } from "./MainWindow";
import type { AgentSnapshot } from "./agentBridge";
import { createLayerActions, createQuickActions } from "./commands";
import { PRESERVE_CHEMISTRY, TEXT_EDIT, policyChemistryRefusals, structureEditChemistry } from "./commitChemistryGuard";
import { loadCompoundLayoutSettings } from "./compoundLayoutSettings";
import { buildDocumentSessionEnvelope, documentSessionRestoreCandidates, parseDocumentSessionEnvelope } from "./documentSession";
import * as workflow from "./documentWorkflow";
import { withStandaloneDrawingToolCommands } from "./drawingTools";
import { applyKeybindingSchemeToCommands } from "./keybindingScheme";
import { KEYBINDING_SCHEME, loadKeybindingSettings } from "./keybindingSettings";
import {
  createDesktopShortcutRegistry, createMainWindowShortcutCommands, defaultClipboardShortcut, enableLastDocumentCloseAction
} from "./keyboardShortcuts";
import { sessionUnavailableCommandIds } from "./sessionUnavailableCommands";
import {
  ELECTRON_MARK_ANGLES,
  ELECTRON_MARK_CHECK_RESULTS,
  ELECTRON_MARK_MOUNTED_IDS,
  ELECTRON_MARK_PRODUCERS,
  editOf,
  hasObservation,
  intrinsicCharges,
  literalContribution,
  markAtomLink,
  markKey,
  marksOf,
  moleculeOf,
  moleculesOf,
  ownerTriples,
  regeneratedIdentity,
  refusalOfResult,
  sameDrawing,
  smilesIdentity,
  runElectronMarkProducer,
  withSelection,
  type ElectronMarkAdmissionResult,
  type ElectronMarkAngle,
  type ElectronMarkCallbackInput,
  type ElectronMarkCheck,
  type ElectronMarkEditResult,
  type ElectronMarkMountedCallbacks,
  type ElectronMarkMountedProducerId,
  type ElectronMarkOwnerRecord,
  type ElectronMarkPayloadResult,
  type ElectronMarkPreviewResult,
  type ElectronMarkProducerResult,
  type ElectronMarkRdkit,
  type ElectronMarkRefusalResult,
  type Point
} from "./testSupport/electronMarkContracts";
import { dropMark, dropMolecule, electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { createToolbarCatalog } from "./toolbars/toolbarCatalog";
import { compoundLayoutRegistry, getToolsetCommandSpecs, sessionAvailableRegistry } from "./toolsets";
import { DOM_COMMAND_EVENT, isDesktopRuntime } from "./window-manager";

// The window opens in the browser runtime. Save flips `isDesktopRuntime` on for its own call so the
// desktop save route writes through `writeTextFile`, which these tests capture instead of a disk. The
// session-restore row mounts in the desktop runtime, where startup restore reads `loadDocumentSession`;
// every call is counted. The other desktop calls a desktop mount makes are answered as the shell
// would answer them on a machine with no stored layout. Off the desktop runtime they do nothing, as
// the real ones do there.
const nativeIo = vi.hoisted(() => {
  const writes: Array<{ path: string; contents: string }> = [];
  const downloads: Array<{ filename: string; result: ExportResult }> = [];
  const state: { desktop: boolean; session: unknown; sessionCalls: number } = { desktop: false, session: undefined, sessionCalls: 0 };
  return { state, writes, downloads };
});
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => nativeIo.state.desktop,
  loadDocumentSession: async () => {
    nativeIo.state.sessionCalls += 1;
    return nativeIo.state.desktop ? nativeIo.state.session : undefined;
  },
  saveDocumentSession: async () => {},
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));
vi.mock("@tauri-apps/plugin-fs", async original => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(),
  writeTextFile: async (path: string | URL, contents: string) => { nativeIo.writes.push({ path: String(path), contents }); }
}));
// A desktop mount names its document window through the shell (`plugin:window|set_title`). The double
// answers that one call as the shell does and passes every other call through unchanged.
vi.mock("@tauri-apps/api/core", async original => {
  const actual = await original<typeof import("@tauri-apps/api/core")>();
  return {
    ...actual,
    invoke: (...call: Parameters<typeof actual.invoke>) =>
      call[0] === "plugin:window|set_title" ? Promise.resolve(undefined) : actual.invoke(...call)
  };
});
// The browser runtime delivers an export as a download; this records the dialog's result instead. A
// desktop mount also subscribes to the shell's queue of files to open, which here holds none.
vi.mock("./documentWindow/files/nativeFiles", async original => {
  const actual = await original<typeof import("./documentWindow/files/nativeFiles")>();
  return {
    ...actual,
    downloadExportResult: (filename: string, result: ExportResult) => { nativeIo.downloads.push({ filename, result }); },
    listenForNativeOpenDocuments: async (handler: () => void) =>
      nativeIo.state.desktop ? () => {} : actual.listenForNativeOpenDocuments(handler),
    takePendingNativeOpenDocuments: async () => nativeIo.state.desktop ? [] : actual.takePendingNativeOpenDocuments()
  };
});

// The mounted keydown handler hands a resolved clipboard chord to the system clipboard without
// canceling it. This pass-through records the command ids it is asked about, so the Cut driver can see
// which command the mounted window resolved; it changes no behavior.
const systemClipboardQueries = vi.hoisted((): string[] => []);
vi.mock("./documentWindow/clipboard/selectionClipboardPlacement", async original => {
  const actual = await original<typeof import("./documentWindow/clipboard/selectionClipboardPlacement")>();
  return {
    ...actual,
    shouldLetSystemClipboardHandleCommand: (commandId: string) => {
      systemClipboardQueries.push(commandId);
      return actual.shouldLetSystemClipboardHandleCommand(commandId);
    }
  };
});

// React's act flag is set for this suite and put back as it was in afterAll.
const actEnvironment: typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean } = globalThis;
const priorActEnvironment = Object.getOwnPropertyDescriptor(actEnvironment, "IS_REACT_ACT_ENVIRONMENT");
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

// ---------------------------------------------------------------------------------------------------
// The rows this suite runs
// ---------------------------------------------------------------------------------------------------

/** The eleven mounted entries this suite supplies, in the order the package names them. */
const HISTORY_IDS = [
  "save-open", "first-commit", "cancel", "undo", "redo", "export", "live-preview", "initial-document", "tab-restore",
  "session-restore", "refused-restore"
] as const satisfies readonly ElectronMarkMountedProducerId[];
type HistoryProducerId = typeof HISTORY_IDS[number];

/** The two platforms these mounted rows inject (the product's shortcut platform type, without Linux). */
type Platform = Extract<ShortcutPlatform, "macos" | "windows">;
const PLATFORMS: readonly Platform[] = ["macos", "windows"];

const DRAWING_SMILES = { A: "C[O-]", B: "CC" } as const;

const registeredChecks = new Map<HistoryProducerId, Set<ElectronMarkCheck>>();
/** Records which of a row's declared checks this suite runs; a final test compares them with the registry. */
function registers(id: HistoryProducerId, ...checks: readonly ElectronMarkCheck[]) {
  const set = registeredChecks.get(id) ?? new Set<ElectronMarkCheck>();
  for (const check of checks) set.add(check);
  registeredChecks.set(id, set);
}

let rdkitModule: ElectronMarkRdkit | undefined;
function rdkit(): ElectronMarkRdkit {
  if (!rdkitModule) throw new Error("RDKit is not loaded");
  return rdkitModule;
}

beforeAll(async () => {
  installDomRdkitLoader();
  rdkitModule = await ensureRdkit();
});
afterAll(() => {
  rdkitModule = undefined;
  resetRdkitForTesting();
  if (priorActEnvironment) Object.defineProperty(actEnvironment, "IS_REACT_ACT_ENVIRONMENT", priorActEnvironment);
  else Reflect.deleteProperty(actEnvironment, "IS_REACT_ACT_ENVIRONMENT");
});

// ---------------------------------------------------------------------------------------------------
// Small typed readers
// ---------------------------------------------------------------------------------------------------

type HistoryState = { canUndo: string | null; canRedo: string | null };
const EMPTY_HISTORY: HistoryState = { canUndo: "false", canRedo: "false" };

const objectIdsIn = (document: ChemDraftDocument) => document.pages[0]!.objects.map(object => object.id);
const textsIn = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.filter((object): object is TextObject => object.type === "text");
const textRecordsIn = (document: ChemDraftDocument) =>
  textsIn(document).map(text => ({ id: text.id, text: text.text, x: text.x, y: text.y }));

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One mark's literal native record, from the shared `storedMarkView` reader. */
function storedMarkRecord(document: ChemDraftDocument, id: string): Record<string, unknown> {
  const record = storedMarkView(document)[0]!.objects.find(object => "id" in object && object.id === id);
  if (!record || record.kind !== "mark") throw new TypeError(`Missing stored mark ${id}`);
  return record;
}
/** One molecule's literal native record, from the shared `storedMarkView` reader. */
function storedMoleculeRecord(document: ChemDraftDocument, id: string): Record<string, unknown> {
  const record = storedMarkView(document)[0]!.objects.find(object => "id" in object && object.id === id);
  if (!record || record.kind !== "molecule") throw new TypeError(`Missing stored molecule ${id}`);
  return record;
}

/** Every stored atom link names a live atom, and every bond end is a live atom. */
function liveLinkFailures(document: ChemDraftDocument): string[] {
  const failures: string[] = [];
  const molecules = moleculesOf(document);
  for (const mark of marksOf(document)) {
    const link = markAtomLink(mark);
    if (!link) continue;
    const host = molecules.find(molecule => molecule.id === link.objectId);
    if (!host?.atoms.some(atom => atom.id === link.atomId)) failures.push(`${mark.id} links a missing atom ${link.objectId}/${link.atomId}`);
  }
  for (const molecule of molecules) {
    for (const bond of molecule.bonds) {
      if (!molecule.atoms.some(atom => atom.id === bond.fromAtomId) || !molecule.atoms.some(atom => atom.id === bond.toAtomId)) {
        failures.push(`${molecule.id}/${bond.id} has a missing end`);
      }
    }
  }
  return failures;
}

/** Each atom's stored markCharge and markRadicals are the sums of the marks whose stored link names it. */
function literalSumFailures(document: ChemDraftDocument): string[] {
  const sums = new Map<string, { charge: number; radicals: number }>();
  for (const mark of marksOf(document)) {
    const link = markAtomLink(mark);
    if (!link) continue;
    const key = JSON.stringify([link.objectId, link.atomId]);
    const sum = sums.get(key) ?? { charge: 0, radicals: 0 };
    const contribution = literalContribution(mark);
    sums.set(key, { charge: sum.charge + contribution.charge, radicals: sum.radicals + contribution.radicals });
  }
  const failures: string[] = [];
  for (const molecule of moleculesOf(document)) {
    for (const atom of molecule.atoms) {
      const sum = sums.get(JSON.stringify([molecule.id, atom.id])) ?? { charge: 0, radicals: 0 };
      if ((atom.markCharge ?? 0) !== sum.charge) failures.push(`${molecule.id}/${atom.id} markCharge ${atom.markCharge ?? 0} != linked ${sum.charge}`);
      if ((atom.markRadicals ?? 0) !== sum.radicals) failures.push(`${molecule.id}/${atom.id} markRadicals ${atom.markRadicals ?? 0} != linked ${sum.radicals}`);
    }
  }
  return failures;
}

/** The identity of A and B read back from molfiles regenerated from `document`, and the one written down. */
function drawingIdentities(document: ChemDraftDocument) {
  return {
    actual: { A: regeneratedIdentity(rdkit(), moleculeOf(document, "A")), B: regeneratedIdentity(rdkit(), moleculeOf(document, "B")) },
    expected: { A: smilesIdentity(rdkit(), DRAWING_SMILES.A), B: smilesIdentity(rdkit(), DRAWING_SMILES.B) }
  };
}

/** The owner records of every mark but `excluded`. */
function ownersWithout(owners: ReadonlyMap<string, ElectronMarkOwnerRecord>, excluded: readonly string[]) {
  const keys = new Set(excluded.map(id => markKey("p", id)));
  return new Map([...owners].filter(([key]) => !keys.has(key)));
}

/** Records (pages' objects or literal views) with the lone pair lp's stored atom id left out; its anchor kind and molecule stay. */
function withoutLonePairAtom(records: readonly object[]): unknown[] {
  return records.map(record => {
    if (!("id" in record) || record.id !== "lp" || !("anchor" in record)) return record;
    const anchor = record.anchor;
    if (!isPlainRecord(anchor)) return record;
    const { atomId: _atomId, ...kept } = anchor;
    return { ...record, anchor: kept };
  });
}
/** A document's pages with lp's stored atom id left out. */
function pagesWithoutLonePairAtom(document: ChemDraftDocument): unknown[] {
  return document.pages.map(page => ({ ...page, objects: withoutLonePairAtom(page.objects) }));
}
/** The angles where a commit or a held preview moves lp's stored atom link (ledger lone-pair-link-moves-on-rotated-molecule). */
const lonePairLinkMoves = (angle: ElectronMarkAngle) => angle === 90 || angle === 180;
/** A document's literal view (storedMarkView) with lp's stored atom id left out. */
const viewWithoutLonePairAtom = (document: ChemDraftDocument) =>
  storedMarkView(document).map(page => ({ ...page, objects: withoutLonePairAtom(page.objects) }));
/** The lone pair lp as its page stores it; fails when it is missing. */
function lonePair(document: ChemDraftDocument): ElectronMarkObject {
  const found = marksOf(document).find(mark => mark.id === "lp");
  if (!found) throw new TypeError("The drawing has no lone pair lp");
  return found;
}
/** Every stored field of lp with its stored atom id left out (its anchor kind and molecule stay). */
const lonePairWithoutAtom = (document: ChemDraftDocument) => withoutLonePairAtom([lonePair(document)])[0];
/** lp's stored atom id: the one field the ledger's defect moves. */
function lonePairAtomId(document: ChemDraftDocument): string {
  const atomId = lonePair(document).anchor.atomId;
  if (typeof atomId !== "string") throw new TypeError("lp is not stored on an atom");
  return atomId;
}
/** lp's stored atom id as stored, or undefined when lp or its atom id is missing (never throws). */
const storedLonePairAtomId = (document: ChemDraftDocument): unknown =>
  marksOf(document).find(mark => mark.id === "lp")?.anchor.atomId;
/**
 * Why lp does not link to a live atom: it is missing, its anchor is not an atom anchor of molecule A, or
 * the atom it names is not one of A's atoms. Empty when lp links to an atom that exists. Unlike
 * `liveLinkFailures`, a link that was removed outright fails here.
 */
function lonePairLinkFailures(document: ChemDraftDocument): string[] {
  const mark = marksOf(document).find(candidate => candidate.id === "lp");
  if (!mark) return ["lp is missing"];
  const anchor = mark.anchor;
  if (anchor.kind !== "atom") return [`lp has a ${anchor.kind} anchor`];
  if (anchor.objectId !== "A") return [`lp links molecule ${String(anchor.objectId)}, not A`];
  if (typeof anchor.atomId !== "string") return ["lp has no stored atom id"];
  const host = moleculesOf(document).find(molecule => molecule.id === anchor.objectId);
  if (!host?.atoms.some(atom => atom.id === anchor.atomId)) return [`lp links a missing atom A/${anchor.atomId}`];
  return [];
}
/** lp's committed owner (commit normalization's assignment), the owner record's field beside the stored link. */
function lonePairOwner(document: ChemDraftDocument): string | null {
  const record = ownerTriples(document).get(markKey("p", "lp"));
  if (!record) throw new TypeError("The owner records have no lone pair lp");
  return record.owner;
}

function xmlDescendants(node: CdxElement): CdxElement[] {
  return [node, ...node.kids.flatMap(xmlDescendants)];
}
function findNativeObject(value: unknown, id: string, type: string): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNativeObject(item, id, type);
      if (found) return found;
    }
    return undefined;
  }
  if (!isPlainRecord(value)) return undefined;
  if (value.id === id && value.type === type) return value;
  for (const child of Object.values(value)) {
    const found = findNativeObject(child, id, type);
    if (found) return found;
  }
  return undefined;
}
/** CDXML contents parsed to the cdx-compat element tree. */
function cdxmlRoot(contents: string): CdxElement {
  return cdxElementFromOrderedTree(new XMLParser({
    preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", trimValues: false
  }).parse(contents));
}
/**
 * What the visible CDXML (not the embedded payload) draws for lone pairs: the ids of its oxygen nodes
 * (`<n Element="8">`) and, for each `SymbolType="LonePair"` graphic, the `represent` children it carries.
 */
function visibleLonePairs(contents: string) {
  const nodes = xmlDescendants(cdxmlRoot(contents));
  return {
    oxygenNodeIds: nodes.filter(node => node.name === "n" && node.attrs.Element === "8").map(node => node.attrs.id),
    lonePairs: nodes.filter(node => node.name === "graphic" && node.attrs.GraphicType === "Symbol" && node.attrs.SymbolType === "LonePair")
      .map(node => node.kids.filter(kid => kid.name === "represent").map(kid => ({ object: kid.attrs.object, attribute: kid.attrs.attribute })))
  };
}
/** The native document embedded in saved or exported CDXML contents, decoded from its object tag. */
function embeddedNativeDocument(contents: string): unknown {
  const root = cdxmlRoot(contents);
  const tag = xmlDescendants(root).find(node => node.name === "objecttag" && node.attrs.Name === ChemDraftObjectTags.nativeDocument);
  const encoded = tag?.attrs.Value ?? tag?.text;
  if (!encoded) throw new TypeError("The contents carry no embedded native document");
  const native: unknown = JSON.parse(decodeBase64UrlUtf8(encoded));
  return native;
}
/** One mark of the embedded native document, with the fields the literal view reads. */
function embeddedMarkRecord(contents: string, id: string) {
  const found = findNativeObject(embeddedNativeDocument(contents), id, "electron-mark");
  if (!found) throw new TypeError(`The embedded native document has no electron mark ${id}`);
  return {
    markKind: found.markKind, charge: found.charge, anchor: found.anchor,
    hasAtomAssociation: Object.hasOwn(found, "atomAssociation"), atomAssociation: found.atomAssociation
  };
}
/** The same fields of a mark's literal record in a document. */
function literalMarkFields(document: ChemDraftDocument, id: string) {
  const record = storedMarkRecord(document, id);
  return {
    markKind: record.markKind, charge: record.charge, anchor: record.anchor,
    hasAtomAssociation: Object.hasOwn(record, "atomAssociation"), atomAssociation: record.atomAssociation
  };
}

async function settle(milliseconds = 5) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, milliseconds)); });
}
async function waitUntil(condition: () => boolean, label: string, attempts = 400) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (condition()) return;
    await settle();
  }
  throw new Error(`Timed out waiting for ${label}`);
}

// ---------------------------------------------------------------------------------------------------
// The mounted window
// ---------------------------------------------------------------------------------------------------

/** One mounted document window. Page points become client points through the page rect and scale. */
interface MountedWindow {
  readonly platform: Platform;
  readonly container: HTMLDivElement;
  snapshot(): AgentSnapshot;
  document(): ChemDraftDocument;
  scale(): number;
  clientPoint(page: Point): Point;
  status(): string;
  history(): HistoryState;
  activeTabTitle(): string | undefined;
  tabTitles(): string[];
  page(): HTMLElement;
  canvas(): HTMLElement;
  /** The ids of the objects the page currently paints. */
  paintedObjectIds(): Set<string>;
  command(commandId: string): Promise<void>;
  pointer(type: string, page: Point, options?: { target?: Element; pointerId?: number; buttons?: number }): Promise<MouseEvent>;
  key(init: KeyboardEventInit, target?: EventTarget): Promise<KeyboardEvent>;
  clickTab(title: string): Promise<void>;
  openNativeEnvelope(contents: string, path: string, displayName: string): Promise<AgentSnapshot>;
  save(): Promise<string>;
  exportCdxml(): Promise<{ filename: string; result: ExportResult }>;
}

interface MountOptions {
  /** The document MainWindow is mounted with (`initialDocument`); omitted, the window starts empty. */
  readonly initialDocument?: ChemDraftDocument;
  /** Mount in the desktop runtime with this saved session for startup restore. */
  readonly restoreSession?: unknown;
}

// The stubbed page sits away from the client origin, so the page-to-client conversion is exercised.
const PAGE_ORIGIN: Point = { x: 40, y: 30 };

async function withMountedWindow<T>(platform: Platform, body: (window: MountedWindow) => Promise<T>, options: MountOptions = {}): Promise<T> {
  const captureMethods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
  const captureDescriptors = captureMethods.map(method => Object.getOwnPropertyDescriptor(Element.prototype, method));
  // The active capture per pointer, as a browser keeps it: one owner per pointer id, moved by a later
  // capture, cleared by the owner's release, by a removed owner and after pointerup or pointercancel.
  const activeCaptures = new Map<number, Element>();
  const captureOwner = (pointerId: number): Element | undefined => {
    const owner = activeCaptures.get(pointerId);
    if (owner && !owner.isConnected) activeCaptures.delete(pointerId);
    return activeCaptures.get(pointerId);
  };
  const captureDouble: Record<(typeof captureMethods)[number], (this: Element, pointerId: number) => unknown> = {
    setPointerCapture(pointerId) { activeCaptures.set(pointerId, this); },
    releasePointerCapture(pointerId) { if (captureOwner(pointerId) === this) activeCaptures.delete(pointerId); },
    hasPointerCapture(pointerId) { return captureOwner(pointerId) === this; }
  };
  for (const method of captureMethods) {
    Object.defineProperty(Element.prototype, method, { configurable: true, value: captureDouble[method] });
  }
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  // The URL and the document title the mount replaces are put back at teardown.
  const priorUrl = window.location.href;
  const priorTitle = window.document.title;
  window.history.replaceState(null, "", "/?agentBridge=1");
  nativeIo.state.desktop = options.restoreSession !== undefined;
  nativeIo.state.session = options.restoreSession;
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const snapshot = (): AgentSnapshot => {
    const bridge = window.__CHEMDRAFT_AGENT__;
    if (!bridge) throw new Error("The agent bridge is not installed");
    return bridge.snapshot();
  };
  const scale = (): number => {
    const viewport: unknown = snapshot().viewport;
    if (typeof viewport !== "object" || viewport === null || !("scale" in viewport) || typeof viewport.scale !== "number") {
      throw new TypeError("The agent viewport has no scale");
    }
    return viewport.scale;
  };
  const page = (): HTMLElement => {
    const element = host.querySelector<HTMLElement>(".page");
    if (!element) throw new Error("No mounted .page");
    return element;
  };
  const canvas = (): HTMLElement => {
    const element = host.querySelector<HTMLElement>(".canvas-region");
    if (!element) throw new Error("No mounted .canvas-region");
    return element;
  };
  const stubGeometry = () => {
    const current = window.__CHEMDRAFT_AGENT__ ? snapshot() : undefined;
    const factor = current ? scale() : 1;
    const width = (current?.page.width ?? 792) * factor, height = (current?.page.height ?? 612) * factor;
    const pageRect = { x: PAGE_ORIGIN.x, y: PAGE_ORIGIN.y, left: PAGE_ORIGIN.x, top: PAGE_ORIGIN.y,
      right: PAGE_ORIGIN.x + width, bottom: PAGE_ORIGIN.y + height, width, height, toJSON: () => ({}) };
    const canvasRect = { x: 0, y: 0, left: 0, top: 0, right: width + 2 * PAGE_ORIGIN.x, bottom: height + 2 * PAGE_ORIGIN.y,
      width: width + 2 * PAGE_ORIGIN.x, height: height + 2 * PAGE_ORIGIN.y, toJSON: () => ({}) };
    const pageElement = host.querySelector<HTMLElement>(".page");
    if (pageElement) pageElement.getBoundingClientRect = () => pageRect;
    const canvasElement = host.querySelector<HTMLElement>(".canvas-region");
    if (canvasElement) canvasElement.getBoundingClientRect = () => canvasRect;
  };
  const clientPoint = (point: Point): Point => {
    const rect = page().getBoundingClientRect();
    const factor = scale();
    return { x: rect.left + point.x * factor, y: rect.top + point.y * factor };
  };
  const tabs = () => [...host.querySelectorAll('[role="tab"]')];
  // A tab button shows its title in its first span; a second span marks unsaved changes (" •").
  const tabTitle = (tab: Element) => tab.querySelector("span")?.textContent ?? undefined;
  const activeTabTitle = () => {
    const active = tabs().find(tab => tab.getAttribute("aria-selected") === "true");
    return active ? tabTitle(active) : undefined;
  };
  const command = async (commandId: string) => {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
    stubGeometry();
  };
  const mounted: MountedWindow = {
    platform,
    container: host,
    snapshot,
    document: () => snapshot().document,
    scale,
    clientPoint,
    status: () => host.querySelector("[data-status-message]")?.textContent ?? "",
    history: () => {
      const main = host.querySelector("main");
      return { canUndo: main?.getAttribute("data-can-undo") ?? null, canRedo: main?.getAttribute("data-can-redo") ?? null };
    },
    activeTabTitle,
    tabTitles: () => tabs().map(tab => tabTitle(tab) ?? ""),
    page,
    canvas,
    paintedObjectIds: () => {
      const ids = new Set<string>();
      for (const element of page().querySelectorAll("[data-object-id], [data-page-svg-object-visual]")) {
        const id = element.getAttribute("data-object-id") ?? element.getAttribute("data-page-svg-object-visual");
        if (id) ids.add(id);
      }
      return ids;
    },
    command,
    async pointer(type, point, pointerOptions = {}) {
      const client = clientPoint(point);
      const buttons = pointerOptions.buttons ?? (type === "pointerdown" ? 1 : 0);
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: client.x, clientY: client.y });
      Object.defineProperties(event, {
        pointerId: { value: pointerOptions.pointerId ?? 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true }
      });
      await act(async () => { (pointerOptions.target ?? page()).dispatchEvent(event); });
      // A browser releases a pointer's capture implicitly once its pointerup or pointercancel is dispatched.
      if (type === "pointerup" || type === "pointercancel") activeCaptures.delete(pointerOptions.pointerId ?? 7);
      stubGeometry();
      return event;
    },
    async key(init, target = canvas()) {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      await act(async () => { target.dispatchEvent(event); });
      stubGeometry();
      return event;
    },
    async clickTab(title) {
      const tab = tabs().find(candidate => tabTitle(candidate) === title);
      if (!(tab instanceof HTMLElement)) throw new Error(`No tab titled ${title}`);
      await act(async () => { tab.click(); });
      await waitUntil(() => activeTabTitle() === title, `the tab ${title}`);
      stubGeometry();
    },
    async openNativeEnvelope(contents, path, displayName) {
      const expected = workflow.openNativeDocument(contents).document;
      if (!expected) throw new Error(`The envelope for ${displayName} does not open`);
      const expectedIds = objectIdsIn(expected);
      // The gate waits for the decoded drawing itself (its whole pages, ids included) and its selection.
      const params = new URLSearchParams();
      params.set("openDocumentText", contents);
      params.set("path", path);
      params.set("displayName", displayName);
      window.history.replaceState(null, "", `/?agentBridge=1#${params.toString()}`);
      await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
      await waitUntil(() => {
        const current = snapshot();
        return current.file.path === path && activeTabTitle() === displayName && isDeepStrictEqual(objectIdsIn(current.document), expectedIds)
          && sameDrawing(current.document, expected)
          && isDeepStrictEqual(current.document.selection, expected.selection);
      }, `the open of ${displayName}`);
      stubGeometry();
      return snapshot();
    },
    async save() {
      const path = snapshot().file.path;
      if (!path) throw new Error("Save needs an opened path");
      const first = nativeIo.writes.length;
      nativeIo.state.desktop = true;
      try {
        await command("document.save");
        await waitUntil(() => nativeIo.writes.slice(first).some(write => write.path === path) && !snapshot().file.dirty, "the save");
      } finally {
        nativeIo.state.desktop = false;
      }
      const written = nativeIo.writes.slice(first).filter(write => write.path === path);
      if (written.length !== 1) throw new Error(`Expected one write to ${path}, got ${written.length}`);
      return written[0]!.contents;
    },
    async exportCdxml() {
      const first = nativeIo.downloads.length;
      const formatSelect = () => host.querySelector<HTMLSelectElement>("#chemdraft-export-format");
      await command("export.open");
      await waitUntil(() => formatSelect() !== null, "the export dialog");
      const select = formatSelect();
      if (!select) throw new Error("The export dialog has no format control");
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "cdxml");
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await waitUntil(() => formatSelect()?.value === "cdxml", "the CDXML format");
      const form = formatSelect()?.closest("form");
      if (!form) throw new Error("The export dialog has no form");
      await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await waitUntil(() => nativeIo.downloads.length > first, "the export download");
      const delivered = nativeIo.downloads.slice(first);
      if (delivered.length !== 1) throw new Error(`Expected one export download, got ${delivered.length}`);
      stubGeometry();
      return delivered[0]!;
    }
  };
  try {
    await act(async () => reactRoot.render(createElement(MainWindow, {
      initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden", initialRulersVisible: false,
      initialCrosshairsVisible: false, nativePalette: false, shortcutPlatform: platform,
      ...(options.initialDocument ? { initialDocument: options.initialDocument } : {})
    })));
    await waitUntil(() => window.__CHEMDRAFT_AGENT__ !== undefined, "the agent bridge");
    stubGeometry();
    return await body(mounted);
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
    delete window.__CHEMDRAFT_AGENT__;
    window.history.replaceState(null, "", priorUrl);
    window.document.title = priorTitle;
    nativeIo.state.desktop = false;
    nativeIo.state.session = undefined;
    vi.unstubAllGlobals();
    captureMethods.forEach((method, index) => {
      const descriptor = captureDescriptors[index];
      if (descriptor) Object.defineProperty(Element.prototype, method, descriptor);
      else Reflect.deleteProperty(Element.prototype, method);
    });
  }
}

/** A fresh file path per case, built by the injected platform's own path rules. */
function casePath(platform: Platform, base: string): { path: string; displayName: string } {
  const displayName = `${base}-${platform}.chemdraft`;
  const rules = platform === "windows" ? win32Path : posixPath;
  const root = platform === "windows" ? `C:${win32Path.sep}` : posixPath.sep;
  return { path: rules.join(root, "Users", "tester", "m01c5", displayName), displayName };
}

/** Opens `fixture` (with its own selection) as a native file at a fresh path after mount. */
async function openFixture(app: MountedWindow, fixture: ChemDraftDocument, base: string) {
  const file = casePath(app.platform, base);
  const installed = await app.openNativeEnvelope(workflow.createNativeSavePayload(fixture).contents, file.path, file.displayName);
  return { installed, ...file };
}

/**
 * The text tool at (60, 60) on empty page: type "note" and finish the edit with Escape. Waits for the
 * editor, then for the committed text and the editor's teardown; no fixed sleeps.
 */
async function commitTextNote(app: MountedWindow): Promise<boolean> {
  const editorElement = () => app.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
  const existing = new Set(textsIn(app.document()).map(text => text.id));
  await app.command("tool.text");
  await app.pointer("pointerdown", { x: 60, y: 60 });
  await app.pointer("pointerup", { x: 60, y: 60 });
  await waitUntil(() => editorElement() !== null, "the text editor");
  const editor = editorElement();
  if (!editor) throw new Error("The text tool opened no editor");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "note");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await app.key({ key: "Escape", code: "Escape" }, editor);
  await waitUntil(() => editorElement() === null
    && textsIn(app.document()).some(text => !existing.has(text.id) && text.text === "note"), "the committed text and the editor's teardown");
  return true;
}

/** What the window shows of its tabs, its file and its history, as an admission's session state. */
interface SessionView {
  tabs: string[];
  activeTab: string | null;
  file: { dirty: boolean; path: string | null };
  history: HistoryState;
}
function sessionViewOf(app: MountedWindow): SessionView {
  const file = app.snapshot().file;
  return { tabs: app.tabTitles(), activeTab: app.activeTabTitle() ?? null, file: { dirty: file.dirty, path: file.path ?? null }, history: app.history() };
}
const sessionStateOf = (view: SessionView) => JSON.stringify(view);

function admissionOf(action: string, sessionCalls: number, view: SessionView, drawingBefore: ChemDraftDocument,
  drawingAfter: ChemDraftDocument): ElectronMarkAdmissionResult {
  return { kind: "admission", harness: "mounted", action, sessionCalls, sessionState: sessionStateOf(view), drawingBefore, drawingAfter };
}

/** A second observation of a row must be one of its declared result kinds, other than the returned one, and not empty. */
function expectDeclaredObservation(id: HistoryProducerId, returned: ElectronMarkProducerResult, observation: ElectronMarkProducerResult) {
  const producer = ELECTRON_MARK_PRODUCERS[id];
  expect(producer.results, `${id}: declared kinds`).toContain(observation.kind);
  expect(observation.kind, `${id}: a second kind`).not.toBe(returned.kind);
  expect(observation.harness, `${id}: harness`).toBe("mounted");
  expect(hasObservation(observation), `${id}: ${observation.kind} observation is not empty`).toBe(true);
}

function payloadOf(result: ElectronMarkProducerResult): ElectronMarkPayloadResult {
  if (result.kind !== "payload") throw new TypeError(`${result.action}: expected a payload, got ${result.kind}`);
  return result;
}
function previewOf(result: ElectronMarkProducerResult): ElectronMarkPreviewResult {
  if (result.kind !== "preview") throw new TypeError(`${result.action}: expected a preview, got ${result.kind}`);
  return result;
}
function admissionOfResult(result: ElectronMarkProducerResult): ElectronMarkAdmissionResult {
  if (result.kind !== "admission") throw new TypeError(`${result.action}: expected an admission, got ${result.kind}`);
  return result;
}

// ---------------------------------------------------------------------------------------------------
// The held provisional bond (cancel and live-preview)
// ---------------------------------------------------------------------------------------------------

const BOND_PRESS: Point = { x: 60, y: 80 };
const BOND_HOLD: Point = { x: 104, y: 80 };
/**
 * The held bond: the drag keeps the first atom at the press and aims one standard-length (22 px) single
 * bond at the pointer, here straight right (aimNativeSingleBondPlacement, documentWorkflow.ts:1145-1172).
 */
const HELD_BOND_ATOMS = [{ element: "C", x: 60, y: 80 }, { element: "C", x: 82, y: 80 }] as const;

/** A painted bond line: its bond id and order, its page end points and whether its stroke shows. */
interface PaintedBondLine { bondId: string | null; order: string | null; from: Point; to: Point; visible: boolean }
/**
 * A line's effective stroke opacity: its `stroke-opacity` (absent means 1; the renderer writes it only
 * when the molecule is not fully opaque, layout-engine index.ts:3631) times its `opacity`.
 */
function effectiveStrokeOpacity(line: Element): number {
  const strokeOpacity = Number(line.getAttribute("stroke-opacity") ?? "1");
  const opacity = Number(line.getAttribute("opacity") ?? "1");
  return Number.isFinite(strokeOpacity) && Number.isFinite(opacity) ? strokeOpacity * opacity : 0;
}

/** The bond lines the page paints in one object's SVG visual group. */
function paintedBondLines(app: MountedWindow, objectId: string): PaintedBondLine[] {
  const selector = `[data-object-id="${objectId}"] line.native-bond-line, [data-page-svg-object-visual="${objectId}"] line.native-bond-line`;
  return [...app.page().querySelectorAll(selector)].map(line => ({
    bondId: line.getAttribute("data-bond-id"), order: line.getAttribute("data-bond-order"),
    from: { x: Number(line.getAttribute("x1")), y: Number(line.getAttribute("y1")) },
    to: { x: Number(line.getAttribute("x2")), y: Number(line.getAttribute("y2")) },
    visible: (line.getAttribute("stroke") ?? "none") !== "none" && Number(line.getAttribute("stroke-width") ?? "0") > 0
      && effectiveStrokeOpacity(line) > 0
  }));
}

interface HeldBond {
  tool: string;
  pressed: ChemDraftDocument;
  held: ChemDraftDocument;
  provisionalId: string | undefined;
  paintedDuringHold: boolean;
  /** The bond lines painted for the provisional object while it is held. */
  paintedBondsDuringHold: PaintedBondLine[];
  historyHeld: HistoryState;
  escapePrevented: boolean;
  status: string;
  afterCancel: ChemDraftDocument;
  paintedAfterCancel: boolean;
  historyAfterCancel: HistoryState;
  /** The drawing, its paint and the history once the same pointer (id 7) is released after the cancel. */
  afterRelease: ChemDraftDocument;
  paintedAfterRelease: boolean;
  historyAfterRelease: HistoryState;
  undoStatus: string;
  afterUndo: ChemDraftDocument;
  historyAfterUndo: HistoryState;
}

/**
 * The bond tool pressed on empty page and held as a drag, then canceled with Escape, then the same
 * pointer released where it was held (a canceled gesture must not commit on its pointerup), then Undo.
 */
async function holdAndCancelBond(app: MountedWindow, start: ChemDraftDocument): Promise<HeldBond> {
  await app.command("tool.bond");
  const tool = app.snapshot().activeToolCommandId;
  await app.pointer("pointermove", BOND_PRESS);
  await app.pointer("pointerdown", BOND_PRESS);
  // Sampled at once: the press itself replaces the drawing with the placement preview.
  const pressed = app.document();
  await app.pointer("pointermove", BOND_HOLD, { buttons: 1 });
  const held = app.document();
  const startIds = new Set(objectIdsIn(start));
  const provisionalId = moleculesOf(held).find(molecule => !startIds.has(molecule.id))?.id;
  const paintedDuringHold = provisionalId !== undefined && app.paintedObjectIds().has(provisionalId);
  const paintedBondsDuringHold = provisionalId === undefined ? [] : paintedBondLines(app, provisionalId);
  const historyHeld = app.history();
  const escape = await app.key({ key: "Escape", code: "Escape" });
  const status = app.status();
  const afterCancel = app.document();
  const paintedAfterCancel = provisionalId !== undefined && app.paintedObjectIds().has(provisionalId);
  const historyAfterCancel = app.history();
  await app.pointer("pointerup", BOND_HOLD, { pointerId: 7 });
  const afterRelease = app.document();
  const paintedAfterRelease = provisionalId !== undefined && app.paintedObjectIds().has(provisionalId);
  const historyAfterRelease = app.history();
  await app.command("edit.undo");
  return {
    tool, pressed, held, provisionalId, paintedDuringHold, paintedBondsDuringHold, historyHeld, escapePrevented: escape.defaultPrevented, status,
    afterCancel, paintedAfterCancel, historyAfterCancel, afterRelease, paintedAfterRelease, historyAfterRelease,
    undoStatus: app.status(), afterUndo: app.document(),
    historyAfterUndo: app.history()
  };
}

/**
 * The held bond is the aimed single bond: its two atoms at the expected end points, one single bond
 * between them, moved from the press frame by the drag, and painted as a visible single bond line.
 */
function expectHeldBondWitness(held: HeldBond) {
  const id = held.provisionalId;
  if (id === undefined) throw new TypeError("The press installed no provisional bond");
  const molecule = moleculeOf(held.held, id);
  const atoms = (candidate: MoleculeObject) => candidate.atoms.map(atom => ({ element: atom.element, x: atom.x, y: atom.y }));
  expect(atoms(molecule)).toStrictEqual(HELD_BOND_ATOMS.map(atom => ({ ...atom })));
  const [from, to] = molecule.atoms;
  if (!from || !to) throw new TypeError("The held bond has fewer than two atoms");
  expect(molecule.bonds.map(bond => ({ fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order })))
    .toStrictEqual([{ fromAtomId: from.id, toAtomId: to.id, order: "single" }]);
  expect(atoms(moleculeOf(held.pressed, id))).not.toStrictEqual(atoms(molecule));
  expect(held.paintedBondsDuringHold).toStrictEqual([{
    bondId: molecule.bonds[0]!.id, order: "single", from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, visible: true
  }]);
}

// ---------------------------------------------------------------------------------------------------
// The Cut driver (sets up the platform Undo of the undo row)
// ---------------------------------------------------------------------------------------------------

type ClipboardDouble = {
  types: string[];
  files: File[];
  setData(type: string, value: string): void;
  getData(type: string): string;
  clearData(): void;
};
/** A writable DataTransfer stand-in for a `cut` event in the browser runtime. */
function clipboardDouble(initial: ReadonlyArray<[string, string]> = []): ClipboardDouble {
  const data = new Map<string, string>(initial);
  const double: ClipboardDouble = {
    types: [...data.keys()],
    files: [],
    setData(type, value) { data.set(type, value); double.types = [...data.keys()]; },
    getData: type => data.get(type) ?? "",
    clearData() { data.clear(); double.types = []; }
  };
  return double;
}

/** The objects Cut selects: molecule A with its own marks. */
const CUT_SELECTION = ["A", "m", "lp"] as const;

/** What the mounted window shows just before a Cut: its full selection (page id included), ids and drawing. */
function preCutView(snapshot: AgentSnapshot) {
  return { selection: snapshot.document.selection, ids: objectIdsIn(snapshot.document), document: snapshot.document };
}
type PreCutView = ReturnType<typeof preCutView>;

/** Two pre-Cut views agree: the same full selection, the same ids and the same pages (`sameDrawing`). */
function expectSamePreCut(actual: PreCutView, expected: PreCutView): void {
  expect(actual.selection).toStrictEqual(expected.selection);
  expect(actual.ids).toStrictEqual(expected.ids);
  expect(sameDrawing(actual.document, expected.document)).toBe(true);
}

/**
 * Shortcut resolution and the clipboard event as separate observations on two equivalent freshly
 * opened drawings: jsdom raises no native `cut` for a keydown, and a cut is never synthesized because a
 * chord did or did not resolve. The platform Undo chord then restores the pre-Cut drawing.
 */
async function driveCut(platform: Platform, drawing: ChemDraftDocument, base: string) {
  const contents = workflow.createNativeSavePayload(drawing).contents;
  const macosNormal: KeyboardEventLike = { key: "x", metaKey: true, ctrlKey: false };
  const windowsNormal: KeyboardEventLike = { key: "x", metaKey: false, ctrlKey: true };
  const normal = platform === "macos" ? macosNormal : windowsNormal;
  const opposite = platform === "macos" ? windowsNormal : macosNormal;
  const undoChord: KeyboardEventInit = { key: "z", code: "KeyZ", metaKey: platform === "macos", ctrlKey: platform === "windows" };
  const first = casePath(platform, `${base}-shortcut`);
  const keydown = await withMountedWindow(platform, async app => {
    const installed = await app.openNativeEnvelope(contents, first.path, first.displayName);
    const mountedDocument = installed.document;
    // The registry the mounted window builds (MainWindow's `toolsetRegistry`, `layerActions`,
    // `quickActions`, `toolCommandSpecs`, `shortcutCommands` and `shortcutRegistry`), from the same
    // exported inputs: the toolbar catalog's registry filtered for compound layouts and for this
    // session's unavailable commands, the layer actions without the desktop-only conditions command in
    // the browser runtime, and the saved keybinding overrides. One tab, no history, no fragment selection.
    const desktop = isDesktopRuntime();
    const compoundLayoutSettings = loadCompoundLayoutSettings();
    const shortcutOverrides = loadKeybindingSettings().overrides?.[KEYBINDING_SCHEME];
    const toolsetRegistry = sessionAvailableRegistry(
      compoundLayoutRegistry(createToolbarCatalog().registry(), compoundLayoutSettings.enabled, compoundLayoutSettings, desktop),
      sessionUnavailableCommandIds(undefined, desktop)
    );
    const registry = createDesktopShortcutRegistry(createMainWindowShortcutCommands({
      quickActions: enableLastDocumentCloseAction(createQuickActions(mountedDocument, workflow.getSelectedMolecule(mountedDocument), {
        canUndo: false, canRedo: false, hasMultipleTabs: false, hasMoleculeFragmentSelection: false
      }), platform),
      layerActions: createLayerActions(mountedDocument, compoundLayoutSettings.enabled, compoundLayoutSettings)
        .filter(action => action.id !== "arrow.conditions" || desktop),
      toolCommandSpecs: applyKeybindingSchemeToCommands(
        withStandaloneDrawingToolCommands(getToolsetCommandSpecs(toolsetRegistry)), shortcutOverrides, platform)
    }, shortcutOverrides, platform), { platform, overrides: shortcutOverrides });
    const chord: KeyboardEventLike = { key: "x", code: "KeyX", metaKey: normal.metaKey, ctrlKey: normal.ctrlKey, altKey: false, shiftKey: false };
    const shortcut = {
      macosNormal: defaultClipboardShortcut(macosNormal, "macos"), windowsNormal: defaultClipboardShortcut(windowsNormal, "windows"),
      macosOpposite: defaultClipboardShortcut(windowsNormal, "macos"), windowsOpposite: defaultClipboardShortcut(macosNormal, "windows"),
      registryNormal: registry.resolve(normal), registryOpposite: registry.resolve(opposite),
      defaultNormal: defaultClipboardShortcut(normal, platform), defaultOpposite: defaultClipboardShortcut(opposite, platform),
      registryDispatched: registry.resolve(chord)
    };
    // The chord about to be dispatched must be Cut in the mounted registry, or the uncanceled keydown proves nothing.
    if (shortcut.registryDispatched !== "clipboard.cut") {
      throw new Error(`The ${platform} registry resolves the dispatched chord to ${String(shortcut.registryDispatched)}, not clipboard.cut`);
    }
    systemClipboardQueries.length = 0;
    const event = await app.key({ key: chord.key, code: chord.code, metaKey: chord.metaKey, ctrlKey: chord.ctrlKey, altKey: false, shiftKey: false });
    const mountedClipboardRoute = [...systemClipboardQueries];
    return {
      shortcut,
      keydown: {
        before: preCutView(installed), after: preCutView(app.snapshot()), defaultPrevented: event.defaultPrevented, mountedClipboardRoute,
        drawingUnchanged: sameDrawing(app.document(), mountedDocument), history: app.history()
      }
    };
  });
  const second = casePath(platform, `${base}-event`);
  const cut = await withMountedWindow(platform, async app => {
    const installed = await app.openNativeEnvelope(contents, second.path, second.displayName);
    const before = preCutView(installed);
    const copy = workflow.createSelectionClipboardPayload(installed.document);
    const copyPayload = copy && workflow.parseSelectionClipboardPayload(workflow.serializeSelectionClipboardPayload(copy));
    const data = clipboardDouble();
    const event = new Event("cut", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    await act(async () => { window.dispatchEvent(event); });
    const after = app.document();
    const historyAfterCut = app.history();
    const decoded = workflow.parseSelectionClipboardPayload(data.getData(workflow.CHEMDRAFT_SELECTION_CLIPBOARD_TYPE));
    const undo = await app.key(undoChord);
    return {
      installed: installed.document, before, copyPayload, decoded, defaultPrevented: event.defaultPrevented, after, historyAfterCut,
      undoPrevented: undo.defaultPrevented, restored: app.snapshot(), historyAfterUndo: app.history()
    };
  });
  return { ...keydown, cut };
}
type CutObservation = Awaited<ReturnType<typeof driveCut>>;

// ---------------------------------------------------------------------------------------------------
// refused-restore: a legacy loose + beside a neutral B, and a standalone bond placed on it
// ---------------------------------------------------------------------------------------------------

const B_ID = "b_mol";
const B_AT: Point = { x: 420, y: 350 };
// A legacy loose "+" 10 px left of B's first atom: commit normalization attributes it to B.
const STEAL_CENTER: Point = { x: B_AT.x - 10, y: B_AT.y };
const BOND_PROBE: Point = { x: 300, y: 450 };

/** A neutral ethane at B_AT: atoms at (420, 350) and (442, 350). */
function withNeutralB(document: ChemDraftDocument): ChemDraftDocument {
  const graph = testMoleculeFromSmiles("CC");
  const atoms = graph.atoms.map((atom, index) => ({ ...atom, x: B_AT.x + index * 22, y: B_AT.y }));
  const molecule: MoleculeObject = { id: B_ID, type: "molecule", x: B_AT.x, y: B_AT.y, width: 22, height: 0,
    rotation: 0, style: {}, atoms, bonds: graph.bonds, structureFormat: "smiles",
    structure: nativeSingleBondGraphSmiles(atoms, graph.bonds), chemistry: nativeSingleBondGraphMetadata(atoms, graph.bonds),
    superatoms: [], rGroups: [] };
  return applyPatches(document, [{ op: "addObject", pageId: document.pages[0]!.id, object: molecule }], { now: phase4Timestamp });
}

/**
 * Molecule A (Boc-glycine) and molecule B charged by a legacy loose "+" as an older file stores it:
 * a plain point anchor at (410, 350) with no atom association (the key absent), its frame centered
 * there, unnormalized. Nothing is selected.
 */
function legacyLooseMarkBesideB() {
  const fixture = electronMarkDropFixture({ kind: "charge", charge: 1 });
  const mark = dropMark(fixture.document);
  const { atomAssociation: _association, ...unassociated } = mark;
  const loose: ElectronMarkObject = {
    ...unassociated, anchor: { kind: "point", point: { x: STEAL_CENTER.x, y: STEAL_CENTER.y } },
    x: STEAL_CENTER.x - mark.width / 2, y: STEAL_CENTER.y - mark.height / 2
  };
  const moved: ChemDraftDocument = { ...fixture.document, pages: fixture.document.pages.map((page, index) => index === 0
    ? { ...page, objects: page.objects.map((object): DocumentObject => object.id === mark.id ? loose : object) } : page) };
  const withB = withNeutralB(moved);
  const document = workflow.selectDocumentObjects(withB, withB.pages[0]!.id, []);
  return { document, markId: mark.id, aId: dropMolecule(document).id };
}
type LegacyLooseMark = ReturnType<typeof legacyLooseMarkBesideB>;

/** The one molecule `next` has that `before` did not. */
function addedMolecule(before: ChemDraftDocument, next: ChemDraftDocument): MoleculeObject {
  const old = new Set(objectIdsIn(before));
  const added = moleculesOf(next).filter(molecule => !old.has(molecule.id));
  const [molecule] = added;
  if (added.length !== 1 || !molecule) throw new TypeError(`Expected one added molecule, got ${added.length}`);
  return molecule;
}

/**
 * Places a standalone structure with `place` so that one of its atoms sits on `target`: placed once
 * at a probe point, then again shifted by the offset of its first atom (standalone placement is a
 * translation of the press point).
 */
function placeWithAnAtomOn(before: ChemDraftDocument, target: Point,
  place: (document: ChemDraftDocument, point: Point) => ChemDraftDocument) {
  const anchor = addedMolecule(before, place(before, BOND_PROBE)).atoms[0];
  if (!anchor) throw new TypeError("The probe placement has no atom");
  const point = { x: BOND_PROBE.x + target.x - anchor.x, y: BOND_PROBE.y + target.y - anchor.y };
  const next = place(before, point);
  const added = addedMolecule(before, next);
  return { next, point, nearest: Math.min(...added.atoms.map(atom => Math.hypot(atom.x - target.x, atom.y - target.y))) };
}

/** B's first atom as the committed normal form credits it: id, formal charge and the share marks give it. */
function firstAtomCredit(document: ChemDraftDocument) {
  const atom = moleculeOf(document, B_ID).atoms[0];
  if (!atom) throw new TypeError("B has no atoms");
  return { id: atom.id, formalCharge: atom.formalCharge, markCharge: atom.markCharge ?? 0 };
}
/** The refusal with its charge-loss detail: a0 would go from charge 1 to 0 (commitChemistryGuard.ts:380-381). */
const B_CHARGE_LOSS = 'Cannot draw this bond without changing the chemistry of molecule "b_mol": its atom "a0" would have charge 0 ' +
  "and 0 radical marks instead of 1 and 0.";

const refusedFor = (operation: string, moleculeId: string) =>
  new RegExp(`^Cannot ${operation} without changing the chemistry of molecule "${moleculeId}": `);

/** Waits for `condition` like `waitUntil`, but reports a timeout as false so a test can assert what it saw. */
async function settledTo(condition: () => boolean, attempts = 400): Promise<boolean> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (condition()) return true;
    await settle();
  }
  return condition();
}

/**
 * The refused bond of refused-restore, drawn when the tab already has history: the legacy file is opened,
 * a text note is committed and undone again, which leaves a Redo entry and the opened drawing with its
 * loose + exactly as the file stores it. The bond is then placed on the + and released, and Redo is used
 * afterwards. Not a registry row: it checks that the refusal's rollback keeps the history it found.
 *
 * A retained Undo entry cannot be set up with the + still loose: the commit that makes the entry is
 * normalized, which stores the + on b_mol/a0 (B keeps its +1), so the bond then steals nothing and the
 * commit check itself has nothing to refuse. Only the opened drawing, reached again by Undo, keeps the +
 * loose, and from there the retained entry is a Redo entry.
 */
async function refuseWithRetainedRedo(platform: Platform) {
  return withMountedWindow(platform, async app => {
    const file = legacyLooseMarkBesideB();
    const { installed } = await openFixture(app, file.document, "refused-history-redo");
    await commitTextNote(app);
    const afterText = app.document();
    await app.command("edit.undo");
    const before = app.document();
    const historyBefore = app.history();
    const placement = placeWithAnAtomOn(before, STEAL_CENTER, (document, point) => workflow.nativeSingleBondToolAtPoint(document, point).document);
    const modelRefusals = policyChemistryRefusals(structureEditChemistry("draw this bond"), {
      before, next: placement.next, after: workflow.committedNormalForm(placement.next), normalize: workflow.committedNormalForm,
      markAtoms: workflow.committedElectronMarkAtoms
    });
    await app.command("tool.bond");
    await app.pointer("pointermove", placement.point);
    await app.pointer("pointerdown", placement.point, { target: app.page() });
    await app.pointer("pointerup", placement.point, { target: app.page() });
    await settledTo(() => app.status() === B_CHARGE_LOSS);
    const status = app.status();
    const after = app.document();
    const historyAfter = app.history();
    await app.command("edit.redo");
    return {
      file, installed: installed.document, afterText, before, historyBefore, placement, modelRefusals, status, after, historyAfter,
      afterRedo: app.document(), historyAfterRedo: app.history(), redoStatus: app.status()
    };
  });
}
type RetainedRedoRefusal = Awaited<ReturnType<typeof refuseWithRetainedRedo>>;

// ---------------------------------------------------------------------------------------------------
// The callbacks
// ---------------------------------------------------------------------------------------------------

interface SaveOpenRecord {
  emptyMount: AgentSnapshot; installed: AgentSnapshot; firstPath: string; secondPath: string; secondName: string;
  reopened: AgentSnapshot; admission: ElectronMarkAdmissionResult;
}
interface FirstCommitRecord { installed: AgentSnapshot; historyAfter: HistoryState }
interface HeldBondRecord { installed: AgentSnapshot; held: HeldBond; preview?: ElectronMarkPreviewResult }
interface HistoryStepRecord {
  installed: AgentSnapshot; afterText: ChemDraftDocument; historyAfterText: HistoryState; afterUndo: ChemDraftDocument;
  historyAfterUndo: HistoryState; undoStatus: string; afterRedo?: ChemDraftDocument; historyAfterRedo?: HistoryState;
  redoStatus?: string; cut?: CutObservation;
}
interface ExportRecord {
  installed: AgentSnapshot; filename: string; result: ExportResult; history: HistoryState;
  /** A deep clone of the opened drawing taken before export was invoked; `installed.document` aliases the live document. */
  openedClone: ChemDraftDocument;
  /** A fresh read of the window's drawing after the download was delivered. */
  afterExport: ChemDraftDocument;
}
interface TabRestoreRecord {
  installed: AgentSnapshot; displayName: string; path: string; parked: ChemDraftDocument; parkedHistory: HistoryState;
  otherTab: { title: string | undefined; objects: number; history: HistoryState }; afterUndo: ChemDraftDocument;
  historyAfterUndo: HistoryState;
}
interface SessionRestoreRecord { displayName: string; status: string }
interface RefusedRestoreRecord {
  emptyMount: AgentSnapshot; file: LegacyLooseMark; installed: AgentSnapshot; path: string; displayName: string; tool: string;
  placement: ReturnType<typeof placeWithAnAtomOn>; modelRefusals: string[]; pressed: ChemDraftDocument;
  provisionalId: string | undefined; historyBefore: HistoryState; historyAfter: HistoryState; admission: ElectronMarkAdmissionResult;
}

/** What each row's mount observed besides its returned result, keyed by `platform|angle`. */
class RowRecords {
  readonly saveOpen = new Map<string, SaveOpenRecord>();
  readonly firstCommit = new Map<string, FirstCommitRecord>();
  readonly cancel = new Map<string, HeldBondRecord>();
  readonly livePreview = new Map<string, HeldBondRecord>();
  readonly undo = new Map<string, HistoryStepRecord>();
  readonly redo = new Map<string, HistoryStepRecord>();
  readonly export = new Map<string, ExportRecord>();
  readonly tabRestore = new Map<string, TabRestoreRecord>();
  readonly sessionRestore = new Map<string, SessionRestoreRecord>();
  readonly refusedRestore = new Map<string, RefusedRestoreRecord>();
}
const recordKey = (platform: Platform, angle: ElectronMarkAngle) => `${platform}|${angle}`;
function recorded<T>(map: ReadonlyMap<string, T>, platform: Platform, angle: ElectronMarkAngle): T {
  const record = map.get(recordKey(platform, angle));
  if (!record) throw new TypeError(`No record at ${platform} ${angle}°`);
  return record;
}

/** A fresh fixture for a row: the shared drawing, or the legacy loose mark for refused-restore. */
function rowFixture(id: HistoryProducerId, angle: ElectronMarkAngle): ChemDraftDocument {
  return id === "refused-restore" ? legacyLooseMarkBesideB().document : electronMarkDrawing(angle);
}

/** This suite's partial callback record: exactly its eleven mounted entries, each mounting a fresh window. */
function historyCallbacks(platform: Platform, records: RowRecords): ElectronMarkMountedCallbacks {
  const key = (input: ElectronMarkCallbackInput) => recordKey(platform, input.angle);

  const textSnapshots = async (app: MountedWindow, fixture: ChemDraftDocument, base: string) => {
    const { installed } = await openFixture(app, fixture, base);
    await commitTextNote(app);
    const afterText = app.document();
    const historyAfterText = app.history();
    await app.command("edit.undo");
    return { installed, afterText, historyAfterText, afterUndo: app.document(), historyAfterUndo: app.history(), undoStatus: app.status() };
  };

  return {
    "save-open": input => withMountedWindow(platform, async app => {
      const emptyMount = app.snapshot();
      const first = casePath(platform, `save-open-${input.angle}`);
      const installed = await app.openNativeEnvelope(workflow.createNativeSavePayload(input.fixture).contents, first.path, first.displayName);
      const saved = await app.save();
      const second = casePath(platform, `save-open-${input.angle}-saved`);
      const calls = nativeIo.state.sessionCalls;
      const reopened = await app.openNativeEnvelope(saved, second.path, second.displayName);
      const admission = admissionOf("reopen the saved bytes at a fresh path", nativeIo.state.sessionCalls - calls, sessionViewOf(app),
        installed.document, reopened.document);
      records.saveOpen.set(key(input), {
        emptyMount, installed, firstPath: first.path, secondPath: second.path, secondName: second.displayName, reopened, admission
      });
      const result: ElectronMarkPayloadResult = {
        kind: "payload", harness: "mounted", action: "File Save", source: installed.document, payload: saved, output: reopened.document
      };
      return result;
    }),

    "first-commit": input => withMountedWindow(platform, async app => {
      const { installed } = await openFixture(app, input.fixture, `first-commit-${input.angle}`);
      await commitTextNote(app);
      const after = app.document();
      const known = new Set(objectIdsIn(installed.document));
      const [text] = textsIn(after).filter(candidate => !known.has(candidate.id));
      if (!text) throw new Error("The text tool committed no text");
      // The producer's own change: the opened drawing plus the one text object the mounted commit added.
      const next = applyPatch(installed.document, { op: "addObject", pageId: installed.document.pages[0]!.id, object: text },
        { now: phase4Timestamp });
      records.firstCommit.set(key(input), { installed, historyAfter: app.history() });
      // The policy the mounted commit uses: finalizeTextEditHistory commits the typing through
      // commitDocumentHistoryFrom(..., "Edit Text", undefined, TEXT_EDIT) (MainWindow.tsx:8388). TEXT_EDIT
      // is exempt, so the guard checks nothing; the row compares the molecules before and after directly.
      const result: ElectronMarkEditResult = {
        kind: "edit", harness: "mounted", action: "insert text note", before: installed.document, next, after, policy: TEXT_EDIT
      };
      return result;
    }),

    cancel: input => withMountedWindow(platform, async app => {
      const { installed } = await openFixture(app, input.fixture, `cancel-${input.angle}`);
      const historyBefore = app.history();
      const held = await holdAndCancelBond(app, installed.document);
      const preview: ElectronMarkPreviewResult = { kind: "preview", harness: "mounted", action: "held provisional bond", frames: [held.held] };
      records.cancel.set(key(input), { installed, held, preview });
      const result: ElectronMarkRefusalResult = {
        kind: "refusal", harness: "mounted", action: "Escape cancels the provisional bond", before: installed.document,
        after: held.afterCancel, message: held.status, historyUnchanged: isDeepStrictEqual(held.historyAfterCancel, historyBefore)
      };
      return result;
    }),

    undo: async input => {
      const steps = await withMountedWindow(platform, app => textSnapshots(app, input.fixture, `undo-${input.angle}`));
      const cut = await driveCut(platform, withSelection(input.fixture, CUT_SELECTION), `undo-cut-${input.angle}`);
      records.undo.set(key(input), { ...steps, cut });
      // A history step commits nothing; its policy records that it keeps chemistry (the row runs no guard check).
      const result: ElectronMarkEditResult = {
        kind: "edit", harness: "mounted", action: "Undo", before: steps.afterText, next: steps.afterUndo, after: steps.afterUndo,
        policy: PRESERVE_CHEMISTRY
      };
      return result;
    },

    redo: input => withMountedWindow(platform, async app => {
      const steps = await textSnapshots(app, input.fixture, `redo-${input.angle}`);
      await app.command("edit.redo");
      const afterRedo = app.document();
      records.redo.set(key(input), { ...steps, afterRedo, historyAfterRedo: app.history(), redoStatus: app.status() });
      const result: ElectronMarkEditResult = {
        kind: "edit", harness: "mounted", action: "Redo", before: steps.afterUndo, next: afterRedo, after: afterRedo, policy: PRESERVE_CHEMISTRY
      };
      return result;
    }),

    export: input => withMountedWindow(platform, async app => {
      const { installed } = await openFixture(app, input.fixture, `export-${input.angle}`);
      const openedClone = structuredClone(installed.document);
      const delivered = await app.exportCdxml();
      records.export.set(key(input), { installed, openedClone, ...delivered, history: app.history(), afterExport: app.document() });
      if (delivered.result.kind !== "text") throw new Error(`The CDXML export delivered ${delivered.result.kind} contents`);
      const output = workflow.openNativeDocument(delivered.result.contents).document;
      const result: ElectronMarkPayloadResult = {
        kind: "payload", harness: "mounted", action: "Export CDXML", source: installed.document, payload: delivered.result.contents,
        ...(output ? { output } : {})
      };
      return result;
    }),

    "live-preview": input => withMountedWindow(platform, async app => {
      const { installed } = await openFixture(app, input.fixture, `live-preview-${input.angle}`);
      const held = await holdAndCancelBond(app, installed.document);
      records.livePreview.set(key(input), { installed, held });
      const result: ElectronMarkPreviewResult = { kind: "preview", harness: "mounted", action: "held provisional bond", frames: [held.held] };
      return result;
    }),

    "initial-document": input => {
      const calls = nativeIo.state.sessionCalls;
      return withMountedWindow(platform, async app => {
        const snapshot = app.snapshot();
        return admissionOf("mount with the initial document", nativeIo.state.sessionCalls - calls, sessionViewOf(app), input.fixture,
          snapshot.document);
      }, { initialDocument: input.fixture });
    },

    "tab-restore": input => withMountedWindow(platform, async app => {
      const { installed, displayName, path } = await openFixture(app, input.fixture, `tab-restore-${input.angle}`);
      await commitTextNote(app);
      const parked = app.document();
      const parkedHistory = app.history();
      await app.command("document.new");
      await waitUntil(() => app.activeTabTitle() === "Untitled" && app.document().pages[0]!.objects.length === 0, "the other tab");
      const otherTab = { title: app.activeTabTitle(), objects: app.document().pages[0]!.objects.length, history: app.history() };
      const calls = nativeIo.state.sessionCalls;
      await app.clickTab(displayName);
      const restored = app.snapshot();
      const view = sessionViewOf(app);
      const sessionCalls = nativeIo.state.sessionCalls - calls;
      await app.command("edit.undo");
      records.tabRestore.set(key(input), {
        installed, displayName, path, parked, parkedHistory, otherTab, afterUndo: app.document(), historyAfterUndo: app.history()
      });
      return admissionOf("reactivate the parked tab", sessionCalls, view, parked, restored.document);
    }),

    "session-restore": async input => {
      const displayName = `session-restore-${input.angle}-${platform}.chemdraft`;
      const payload = workflow.createNativeSavePayload(input.fixture);
      const session = buildDocumentSessionEnvelope({ contents: payload.contents, payloadHash: payload.payloadHash },
        { dirty: false }, displayName, false);
      // The saved document as startup restore decodes it (MainWindow.tsx:11262-11288): the envelope,
      // its restore candidates, each tab envelope, then the native reader on the tab's contents.
      const envelope = parseDocumentSessionEnvelope(session);
      if (!envelope) throw new TypeError("The session envelope does not parse");
      const decodedTabs = documentSessionRestoreCandidates(envelope).map(raw => parseDocumentSessionEnvelope(raw, true));
      const [decodedTab] = decodedTabs;
      if (decodedTabs.length !== 1 || !decodedTab) throw new TypeError(`Expected one session tab, got ${decodedTabs.length}`);
      const decoded = workflow.openNativeDocument(decodedTab.contents).document;
      if (!decoded) throw new TypeError("The session tab's contents do not open");
      const calls = nativeIo.state.sessionCalls;
      return withMountedWindow(platform, async app => {
        await waitUntil(() => app.activeTabTitle() === displayName
          && isDeepStrictEqual(storedMarkView(app.document()), storedMarkView(decoded)), "the restored session tab");
        const snapshot = app.snapshot();
        const view = sessionViewOf(app);
        const sessionCalls = nativeIo.state.sessionCalls - calls;
        records.sessionRestore.set(key(input), { displayName, status: app.status() });
        return admissionOf("restore the saved session at startup", sessionCalls, view, decoded, snapshot.document);
      }, { restoreSession: session });
    },

    "refused-restore": input => withMountedWindow(platform, async app => {
      const file: LegacyLooseMark = { document: input.fixture, markId: dropMark(input.fixture).id, aId: dropMolecule(input.fixture).id };
      const emptyMount = app.snapshot();
      const calls = nativeIo.state.sessionCalls;
      const { installed, path, displayName } = await openFixture(app, input.fixture, `refused-restore-${input.angle}`);
      const admission = admissionOf("open the legacy loose-mark file", nativeIo.state.sessionCalls - calls, sessionViewOf(app),
        input.fixture, installed.document);
      const before = installed.document;
      const placement = placeWithAnAtomOn(before, STEAL_CENTER, (document, point) => workflow.nativeSingleBondToolAtPoint(document, point).document);
      const modelRefusals = policyChemistryRefusals(structureEditChemistry("draw this bond"), {
        before, next: placement.next, after: workflow.committedNormalForm(placement.next), normalize: workflow.committedNormalForm,
        markAtoms: workflow.committedElectronMarkAtoms
      });
      const historyBefore = app.history();
      await app.command("tool.bond");
      const tool = app.snapshot().activeToolCommandId;
      await app.pointer("pointermove", placement.point);
      await app.pointer("pointerdown", placement.point, { target: app.page() });
      // Sampled at once: the press itself installs the provisional standalone bond.
      const pressed = app.document();
      const startIds = new Set(objectIdsIn(before));
      const provisionalId = moleculesOf(pressed).find(molecule => !startIds.has(molecule.id))?.id;
      await app.pointer("pointerup", placement.point, { target: app.page() });
      // The refusal reaches the status line after the release, possibly behind a generic placement status;
      // wait for the refusal itself rather than for any change or a fixed time.
      await waitUntil(() => app.status() === B_CHARGE_LOSS, "the refusal status");
      const after = app.document();
      const historyAfter = app.history();
      records.refusedRestore.set(key(input), {
        emptyMount, file, installed, path, displayName, tool, placement, modelRefusals, pressed, provisionalId, historyBefore, historyAfter, admission
      });
      const result: ElectronMarkRefusalResult = {
        kind: "refusal", harness: "mounted", action: "draw this bond", before, after, message: app.status(),
        historyUnchanged: isDeepStrictEqual(historyAfter, historyBefore)
      };
      return result;
    })
  };
}

// ---------------------------------------------------------------------------------------------------
// The registry and this suite's callback record
// ---------------------------------------------------------------------------------------------------

describe("the file, history and restore entries of ELECTRON_MARK_PRODUCERS", () => {
  it("are eleven mounted entries, each declaring an independent witness or a policy and the kinds this suite returns", () => {
    expect(HISTORY_IDS).toHaveLength(11);
    expect(new Set(HISTORY_IDS).size).toBe(11);
    for (const id of HISTORY_IDS) {
      const producer = ELECTRON_MARK_PRODUCERS[id];
      expect(ELECTRON_MARK_MOUNTED_IDS, id).toContain(id);
      expect(producer.family, id).toBe("mounted");
      expect(producer.harness, id).toBe("mounted");
    }
  });

  it("this suite's callback record supplies exactly its eleven ids, and every other mounted id fails for want of a callback", async () => {
    const callbacks = historyCallbacks("macos", new RowRecords());
    expect(Object.keys(callbacks).sort()).toStrictEqual([...HISTORY_IDS].sort());
    // The other mounted ids belong to other packages: none has a callback here, and none is run here.
    const others = ELECTRON_MARK_MOUNTED_IDS.filter(id => !HISTORY_IDS.some(own => own === id));
    expect(others).toHaveLength(8);
    for (const id of others) expect(Object.hasOwn(callbacks, id), id).toBe(false);
    // The registry's missing-callback failure, shown on this suite's own ids: each one, run with a record
    // that lacks it, fails before anything mounts.
    for (const id of HISTORY_IDS) {
      const without: ElectronMarkMountedCallbacks = { ...callbacks };
      Reflect.deleteProperty(without, id);
      await expect(runElectronMarkProducer(id, { angle: 0, fixture: rowFixture(id, 0), mounted: without }))
        .rejects.toThrow(`No mounted callback for producer ${id}`);
    }
  });

  it("every declared check of these rows is carried by one of the row's declared result kinds", () => {
    for (const id of HISTORY_IDS) {
      const producer = ELECTRON_MARK_PRODUCERS[id];
      for (const check of producer.checks) {
        expect(ELECTRON_MARK_CHECK_RESULTS[check].some(kind => producer.results.includes(kind)), `${id}: ${check}`).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------------------------------

/** The lone pair of the shared drawing, whose stored link a commit moves at 90° and 180°. */
const LONE_PAIR_DEFECT = "lone-pair-link-moves-on-rotated-molecule";

describe.each(PLATFORMS)("file, history and restore rows (%s)", platform => {
  const records = new RowRecords();
  const results = new Map<string, ElectronMarkProducerResult>();
  const resultKey = (id: HistoryProducerId, angle: ElectronMarkAngle) => `${id}|${angle}`;
  const resultOf = (id: HistoryProducerId, angle: ElectronMarkAngle): ElectronMarkProducerResult => {
    const result = results.get(resultKey(id, angle));
    if (!result) throw new TypeError(`${id} at ${angle}° did not run`);
    return result;
  };
  /** Every (id, angle) this suite schedules, recorded as the suite is collected, whatever tests are selected. */
  const scheduled = new Set<string>();
  /** Runs `id` through the registry with this suite's partial callback record and a fresh fixture. */
  const runRow = (id: HistoryProducerId, angle: ElectronMarkAngle) => {
    scheduled.add(resultKey(id, angle));
    beforeAll(async () => {
      results.set(resultKey(id, angle), await runElectronMarkProducer(id, {
        angle, fixture: rowFixture(id, angle), mounted: historyCallbacks(platform, records)
      }));
    });
  };

  describe("save-open", () => {
    registers("save-open", "payload-source", "session-admission", "owners", "live-links", "literal-sums", "identity");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("save-open", angle);
        const record = () => recorded(records.saveOpen, platform, angle);
        const payload = () => payloadOf(resultOf("save-open", angle));

        it("mounts empty, opens the fixture after mount, Saves once to the opened path and reopens the bytes at a fresh path", () => {
          expect(record().emptyMount.document.pages[0]!.objects).toStrictEqual([]);
          expect(record().emptyMount.file).toStrictEqual({ dirty: false, path: undefined });
          expect(record().installed.file).toStrictEqual({ dirty: false, path: record().firstPath });
          expect(storedMarkView(record().installed.document)).toStrictEqual(storedMarkView(electronMarkDrawing(angle)));
          expect(record().reopened.file).toStrictEqual({ dirty: false, path: record().secondPath });
        });

        it("payload-source: the Save bytes are the native save payload of the opened drawing, with its marks and literal links", () => {
          const result = payload();
          expect(result.payload).toBe(workflow.createNativeSavePayload(result.source).contents);
          if (typeof result.payload !== "string") throw new TypeError("The Save payload is not text");
          for (const id of ["m", "lp", "free"]) {
            expect(embeddedMarkRecord(result.payload, id), id).toStrictEqual(literalMarkFields(result.source, id));
          }
        });

        it("session-admission: the reopened tab is admitted clean at its fresh path with empty Undo and Redo", () => {
          const admission = record().admission;
          expectDeclaredObservation("save-open", payload(), admission);
          expect(admission.sessionCalls).toBe(0);
          expect(admission.sessionState).toBe(sessionStateOf({
            tabs: [casePath(platform, `save-open-${angle}`).displayName, record().secondName], activeTab: record().secondName,
            file: { dirty: false, path: record().secondPath }, history: EMPTY_HISTORY
          }));
          expect(storedMarkView(admission.drawingAfter)).toStrictEqual(storedMarkView(admission.drawingBefore));
        });

        it("owners: every mark's committed owner and stored link are those of the opened drawing", () => {
          const result = payload();
          if (!result.output) throw new TypeError("The Save row reopened nothing");
          expect(ownerTriples(result.output)).toStrictEqual(ownerTriples(result.source));
        });

        it("live-links and literal-sums: the reopened drawing's links name live atoms and its stored shares are their sums", () => {
          const output = payload().output;
          if (!output) throw new TypeError("The Save row reopened nothing");
          expect(liveLinkFailures(output)).toStrictEqual([]);
          expect(literalSumFailures(output)).toStrictEqual([]);
        });

        it("identity: A and B read back from regenerated molfiles of the reopened drawing", () => {
          const output = payload().output;
          if (!output) throw new TypeError("The Save row reopened nothing");
          const identities = drawingIdentities(output);
          expect(identities.actual).toStrictEqual(identities.expected);
        });
      });
    }
  });

  describe("first-commit", () => {
    registers("first-commit", "commit-guard", "owners", "live-links", "literal-sums", "base-charge", "identity");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("first-commit", angle);
        const edit = () => editOf(resultOf("first-commit", angle));
        const record = () => recorded(records.firstCommit, platform, angle);

        it("the first commit of the opened tab adds the one text \"note\" as one Undo step", () => {
          const result = edit();
          const added = textRecordsIn(result.after).filter(text => !objectIdsIn(result.before).includes(text.id));
          expect(added.map(text => text.text)).toStrictEqual(["note"]);
          expect(objectIdsIn(result.after)).toStrictEqual([...objectIdsIn(result.before), added[0]!.id]);
          expect(record().installed.file.dirty).toBe(false);
          expect(record().historyAfter).toStrictEqual({ canUndo: "true", canRedo: "false" });
        });

        it("commit-guard: the commit keeps every molecule's chemistry", () => {
          const result = edit();
          // The observation carries TEXT_EDIT, which the guard exempts, so the guard's answer proves nothing:
          // the preservation assertion is the whole mounted graphs, atom and bond ids, orders, charges and
          // coordinates included.
          expect(moleculesOf(result.after)).toStrictEqual(moleculesOf(result.before));
        });

        it("owners: every mark's committed owner and stored link are those of the opened drawing (lp judged apart)", () => {
          const result = edit();
          expect(ownersWithout(ownerTriples(result.after), ["lp"])).toStrictEqual(ownersWithout(ownerTriples(result.before), ["lp"]));
        });

        it("owners: the lone pair lp is still there with every field but its stored atom id, and its committed owner, unchanged", () => {
          const result = edit();
          expect(lonePairWithoutAtom(result.after)).toStrictEqual(lonePairWithoutAtom(result.before));
          expect(lonePairOwner(result.after)).toStrictEqual(lonePairOwner(result.before));
        });

        if (angle === 0 || angle === 37) {
          it("owners: the lone pair lp keeps its committed owner and stored link", () => {
            const result = edit();
            expect(ownerTriples(result.after).get(markKey("p", "lp"))).toStrictEqual(ownerTriples(result.before).get(markKey("p", "lp")));
          });
        } else {
          const observed: { after?: string; before?: string } = {};
          beforeAll(() => {
            const result = edit();
            observed.after = lonePairAtomId(result.after);
            observed.before = lonePairAtomId(result.before);
          });
          // Used to pin LONE_PAIR_DEFECT (the commit moved lp's stored link from O to C); the stored link wins.
          it(`${LONE_PAIR_DEFECT} (fixed) | first-commit keeps the lone pair on O | ${angle}°`, () => {
            expect(observed.before).toBe("o");
            expect(observed.after).toBe(observed.before);
          });
        }

        it("live-links and literal-sums: the committed drawing's links name live atoms and its stored shares are their sums", () => {
          expect(liveLinkFailures(edit().after)).toStrictEqual([]);
          expect(literalSumFailures(edit().after)).toStrictEqual([]);
        });

        it("base-charge: every atom keeps its intrinsic charge", () => {
          const result = edit();
          const before = intrinsicCharges(result.before);
          const after = intrinsicCharges(result.after);
          expect([...after].filter(([key]) => before.has(key))).toStrictEqual([...before]);
        });

        it("identity: A and B read back from regenerated molfiles of the committed drawing", () => {
          const identities = drawingIdentities(edit().after);
          expect(identities.actual).toStrictEqual(identities.expected);
        });
      });
    }
  });

  describe("cancel", () => {
    registers("cancel", "painted-frames", "unchanged-history");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("cancel", angle);
        const refusal = () => refusalOfResult(resultOf("cancel", angle));
        const record = () => recorded(records.cancel, platform, angle);

        it("the bond tool's held press installs a provisional standalone bond, and Escape cancels it", () => {
          const held = record().held;
          expect(held.tool).toBe("tool.bond");
          expect(held.provisionalId).toBeDefined();
          expect(moleculeOf(held.held, held.provisionalId!).bonds).toHaveLength(1);
          expect(objectIdsIn(held.held)).toStrictEqual([...objectIdsIn(record().installed.document), held.provisionalId]);
          expectHeldBondWitness(held);
          expect(held.escapePrevented).toBe(true);
          expect(refusal().message).toBe("Single bond molecule canceled");
        });

        it("painted-frames: the held frame painted the provisional bond over the opened drawing, and the cancel removed it", () => {
          const preview = record().preview;
          if (!preview) throw new TypeError("The cancel row recorded no preview");
          expectDeclaredObservation("cancel", refusal(), preview);
          expect(preview.frames).toStrictEqual([record().held.held]);
          expect([record().held.paintedDuringHold, record().held.paintedAfterCancel]).toStrictEqual([true, false]);
        });

        it("unchanged-history: the cancel leaves no Undo step and the opened drawing (lp's stored atom id judged apart)", () => {
          const result = refusal();
          expect(result.historyUnchanged).toBe(true);
          expect(result.after).toBeDefined();
          expect(pagesWithoutLonePairAtom(result.after!)).toStrictEqual(pagesWithoutLonePairAtom(result.before));
          // Whatever its stored atom id, lp still links to an atom that exists, after the cancel and after Undo.
          expect(lonePairLinkFailures(result.after!)).toStrictEqual([]);
          expect(lonePairLinkFailures(record().held.afterUndo)).toStrictEqual([]);
          expect(record().held.historyHeld).toStrictEqual(EMPTY_HISTORY);
          expect(record().held.historyAfterCancel).toStrictEqual(EMPTY_HISTORY);
          expect(record().held.undoStatus).toBe("Nothing to undo");
          expect(pagesWithoutLonePairAtom(record().held.afterUndo)).toStrictEqual(pagesWithoutLonePairAtom(result.before));
        });

        it("unchanged-history: releasing the same pointer after Escape places nothing and records no Undo step", () => {
          const held = record().held;
          const opened = record().installed.document;
          expect(objectIdsIn(held.afterRelease)).toStrictEqual(objectIdsIn(opened));
          expect(moleculesOf(held.afterRelease).map(molecule => molecule.id)).not.toContain(held.provisionalId);
          expect(held.paintedAfterRelease).toBe(false);
          expect(pagesWithoutLonePairAtom(held.afterRelease)).toStrictEqual(pagesWithoutLonePairAtom(held.afterCancel));
          expect(lonePairLinkFailures(held.afterRelease)).toStrictEqual([]);
          expect(held.historyAfterRelease).toStrictEqual(EMPTY_HISTORY);
          // Undo comes after the release; nothing was recorded for it to undo.
          expect(held.undoStatus).toBe("Nothing to undo");
          expect(held.historyAfterUndo).toStrictEqual(EMPTY_HISTORY);
        });

        if (!lonePairLinkMoves(angle)) {
          it("unchanged-history: the cancel restores the exact opened drawing", () => {
            const result = refusal();
            expect(result.after!.pages).toStrictEqual(result.before.pages);
            expect(record().held.afterUndo.pages).toStrictEqual(result.before.pages);
          });
        } else {
          // Fixed: the cancel restores the opened lone-pair atom. Every other field, and lp's link to a live atom, is checked above.
          // The strict helper fails inside the test, so a missing id fails this test alone.
          it(`${LONE_PAIR_DEFECT} | cancel | Escape restores the opened lone-pair atom after a held bond preview | ${angle}°`, () => {
            const result = refusal();
            if (!result.after) throw new TypeError("The cancel returned no drawing");
            expect(lonePairAtomId(result.after)).toBe(lonePairAtomId(result.before));
          });
        }
      });
    }
  });

  describe("undo", () => {
    registers("undo", "owners", "live-links", "literal-sums", "identity");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("undo", angle);
        const edit = () => editOf(resultOf("undo", angle));
        const record = () => recorded(records.undo, platform, angle);
        const cut = () => {
          const observation = record().cut;
          if (!observation) throw new TypeError("The undo row recorded no Cut");
          return observation;
        };

        it("Undo steps back from the text snapshot to the exact opened drawing", () => {
          const result = edit();
          expect(record().historyAfterText).toStrictEqual({ canUndo: "true", canRedo: "false" });
          expect(textRecordsIn(result.before).map(text => text.text)).toStrictEqual(["note"]);
          expect(result.after.pages).toStrictEqual(record().installed.document.pages);
          expect(record().undoStatus).toBe("Undid last document change");
          expect(record().historyAfterUndo).toStrictEqual({ canUndo: "false", canRedo: "true" });
        });

        it("owners: every mark's committed owner and stored link are those of the opened drawing", () => {
          expect(ownerTriples(edit().after)).toStrictEqual(ownerTriples(record().installed.document));
        });

        it("live-links and literal-sums: the restored drawing's links name live atoms and its stored shares are their sums", () => {
          expect(liveLinkFailures(edit().after)).toStrictEqual([]);
          expect(literalSumFailures(edit().after)).toStrictEqual([]);
        });

        it("identity: A and B read back from regenerated molfiles of the restored drawing", () => {
          const identities = drawingIdentities(edit().after);
          expect(identities.actual).toStrictEqual(identities.expected);
        });

        it(`Cut setup (${platform}): the injected chord is Cut and the opposite modifier is not`, () => {
          expect(cut().shortcut).toStrictEqual({
            macosNormal: "clipboard.cut", windowsNormal: "clipboard.cut", macosOpposite: undefined, windowsOpposite: undefined,
            registryNormal: "clipboard.cut", registryOpposite: undefined, defaultNormal: "clipboard.cut", defaultOpposite: undefined,
            registryDispatched: "clipboard.cut"
          });
        });

        it(`Cut setup (${platform}): the normal Cut keydown is left uncanceled for the system clipboard and changes nothing`, () => {
          const keydown = cut().keydown;
          expect(keydown.before.selection.objectIds).toStrictEqual([...CUT_SELECTION]);
          expect(keydown.defaultPrevented).toBe(false);
          expect(keydown.mountedClipboardRoute).toStrictEqual(["clipboard.cut"]);
          expect(keydown.drawingUnchanged).toBe(true);
          expect(keydown.after.selection.objectIds).toStrictEqual([...CUT_SELECTION]);
          expectSamePreCut(keydown.after, keydown.before);
          expect(keydown.history).toStrictEqual(EMPTY_HISTORY);
        });

        it(`Cut setup (${platform}): one cut event writes the copy payload and removes A with its marks`, () => {
          const event = cut().cut;
          expect(event.before.selection.objectIds).toStrictEqual([...CUT_SELECTION]);
          // The two freshly opened pre-Cut drawings are the same drawing with the same selection.
          expectSamePreCut(event.before, cut().keydown.before);
          expect(event.defaultPrevented).toBe(true);
          expect(workflow.CHEMDRAFT_SELECTION_CLIPBOARD_TYPE).toBe("application/x-chemdraft-selection+json");
          expect(event.decoded).toBeDefined();
          // The payload builds its objects in page order, so check membership, not order.
          expect([...event.decoded!.objects.map(object => object.id)].sort()).toStrictEqual([...CUT_SELECTION].sort());
          expect(event.decoded!.selectionIds).toStrictEqual([...CUT_SELECTION]);
          expect(event.decoded).toStrictEqual(event.copyPayload);
          expect(objectIdsIn(event.after)).toStrictEqual(event.before.ids.filter(id => !CUT_SELECTION.some(cutId => cutId === id)));
          expect(event.historyAfterCut).toStrictEqual({ canUndo: "true", canRedo: "false" });
        });

        it(`Cut setup (${platform}): the platform Undo chord restores the pre-Cut ids, marks and chemistry`, () => {
          const event = cut().cut;
          expect(event.undoPrevented).toBe(true);
          expect(objectIdsIn(event.restored.document)).toStrictEqual(event.before.ids);
          expect(storedMarkView(event.restored.document)).toStrictEqual(storedMarkView(event.before.document));
          expect(ownerTriples(event.restored.document)).toStrictEqual(ownerTriples(event.installed));
          expect(event.historyAfterUndo).toStrictEqual({ canUndo: "false", canRedo: "true" });
          const identities = drawingIdentities(event.restored.document);
          expect(identities.actual).toStrictEqual(identities.expected);
        });
      });
    }
  });

  describe("redo", () => {
    registers("redo", "owners", "live-links", "literal-sums", "identity");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("redo", angle);
        const edit = () => editOf(resultOf("redo", angle));
        const record = () => recorded(records.redo, platform, angle);

        it("Redo steps forward from the opened drawing to the exact text snapshot", () => {
          const result = edit();
          expect(result.before.pages).toStrictEqual(record().installed.document.pages);
          expect(record().historyAfterUndo).toStrictEqual({ canUndo: "false", canRedo: "true" });
          expect(result.after.pages).toStrictEqual(record().afterText.pages);
          expect(textRecordsIn(result.after).map(text => text.text)).toStrictEqual(["note"]);
          expect(record().redoStatus).toBe("Redid document change");
          expect(record().historyAfterRedo).toStrictEqual({ canUndo: "true", canRedo: "false" });
        });

        it("owners: every mark's committed owner and stored link are those of the text snapshot", () => {
          expect(ownerTriples(edit().after)).toStrictEqual(ownerTriples(record().afterText));
        });

        it("live-links and literal-sums: the restored drawing's links name live atoms and its stored shares are their sums", () => {
          expect(liveLinkFailures(edit().after)).toStrictEqual([]);
          expect(literalSumFailures(edit().after)).toStrictEqual([]);
        });

        it("identity: A and B read back from regenerated molfiles of the restored drawing", () => {
          const identities = drawingIdentities(edit().after);
          expect(identities.actual).toStrictEqual(identities.expected);
        });
      });
    }
  });

  describe("export", () => {
    registers("export", "payload-source");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("export", angle);
        const payload = () => payloadOf(resultOf("export", angle));
        const record = () => recorded(records.export, platform, angle);
        const contents = () => {
          const value = payload().payload;
          if (typeof value !== "string") throw new TypeError("The CDXML export is not text");
          return value;
        };

        it("the export dialog delivers one CDXML file of the opened drawing and records no history", () => {
          expect(record().filename).toBe(`export-${angle}-${platform}.cdxml`);
          expect(record().result.mimeType).toBe("chemical/x-cdxml");
          expect(payload().source.pages).toStrictEqual(record().openedClone.pages);
          expect(record().history).toStrictEqual(EMPTY_HISTORY);
        });

        it("the window's drawing read fresh after the delivery is still the opened drawing, every mark included", () => {
          const after = record().afterExport;
          expect(after.pages).toStrictEqual(record().openedClone.pages);
          expect(storedMarkView(after)).toStrictEqual(storedMarkView(record().openedClone));
          expect(marksOf(after).map(mark => mark.id).sort()).toStrictEqual(["free", "lp", "m"]);
        });

        it("payload-source: the dialog's output is exportPhase4Cdxml's for the opened drawing", () => {
          expect(contents()).toBe(workflow.exportPhase4Cdxml(payload().source, { creationProgram: "ChemDraft" }).contents);
        });

        it("payload-source: the visible CDXML draws lp as one LonePair symbol attached to the exported atom for A/o", () => {
          // The exported drawing links lp to A/o (the drawing's only oxygen), so the visible graphic must name
          // that oxygen's node; this reads the CDXML elements only, never the embedded payload.
          expect(lonePair(payload().source).anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
          const visible = visibleLonePairs(contents());
          expect(visible.oxygenNodeIds).toHaveLength(1);
          expect(visible.oxygenNodeIds[0]).toEqual(expect.any(String));
          expect(visible.oxygenNodeIds[0]).not.toBe("");
          expect(visible.lonePairs).toStrictEqual([[{ object: visible.oxygenNodeIds[0], attribute: "Radical" }]]);
        });

        it("payload-source: the decoded native payload keeps the marks, their literal links and the chemistry", () => {
          const result = payload();
          for (const id of ["m", "lp", "free"]) {
            expect(embeddedMarkRecord(contents(), id), id).toStrictEqual(literalMarkFields(result.source, id));
          }
          if (!result.output) throw new TypeError("The CDXML export decoded to no drawing");
          expect(storedMarkView(result.output)).toStrictEqual(storedMarkView(result.source));
          expect(ownerTriples(result.output)).toStrictEqual(ownerTriples(result.source));
          expect(liveLinkFailures(result.output)).toStrictEqual([]);
          expect(literalSumFailures(result.output)).toStrictEqual([]);
          const identities = drawingIdentities(result.output);
          expect(identities.actual).toStrictEqual(identities.expected);
        });
      });
    }
  });

  describe("live-preview", () => {
    registers("live-preview", "painted-frames", "row-geometry");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("live-preview", angle);
        const preview = () => previewOf(resultOf("live-preview", angle));
        const record = () => recorded(records.livePreview, platform, angle);

        it("painted-frames: the held bond's installed preview document is the painted frame, with no release and no new history", () => {
          const result = preview();
          const held = record().held;
          expect(held.tool).toBe("tool.bond");
          expect(result.frames).toStrictEqual([held.held]);
          expect(result.release).toBeUndefined();
          expect(held.provisionalId).toBeDefined();
          expect(moleculeOf(held.held, held.provisionalId!).bonds).toHaveLength(1);
          expectHeldBondWitness(held);
          expect(held.paintedDuringHold).toBe(true);
          expect(held.historyHeld).toStrictEqual(EMPTY_HISTORY);
        });

        /** The frame's literal records without the provisional bond, and the opened drawing's. */
        const frameRecords = () => {
          const provisionalId = record().held.provisionalId;
          return {
            kept: storedMarkView(preview().frames[0]!)[0]!.objects.filter(object => !("id" in object && object.id === provisionalId)),
            opened: storedMarkView(record().installed.document)[0]!.objects
          };
        };

        it("row-geometry: the frame adds only the provisional bond and keeps every opened object's literal record (lp's stored atom id judged apart)", () => {
          const frame = preview().frames[0]!;
          expect(objectIdsIn(frame)).toStrictEqual([...objectIdsIn(record().installed.document), record().held.provisionalId]);
          const { kept, opened } = frameRecords();
          expect(withoutLonePairAtom(kept)).toStrictEqual(withoutLonePairAtom(opened));
          // Whatever its stored atom id, lp links to an atom that exists in the press preview and in the held frame.
          expect(lonePairLinkFailures(record().held.pressed)).toStrictEqual([]);
          expect(lonePairLinkFailures(frame)).toStrictEqual([]);
        });

        it("row-geometry: the cancel after the hold restores the opened drawing with no history (lp's stored atom id judged apart)", () => {
          const held = record().held;
          expect(held.status).toBe("Single bond molecule canceled");
          expect(pagesWithoutLonePairAtom(held.afterCancel)).toStrictEqual(pagesWithoutLonePairAtom(record().installed.document));
          expect(lonePairLinkFailures(held.afterCancel)).toStrictEqual([]);
          expect(held.paintedAfterCancel).toBe(false);
          expect(held.historyAfterCancel).toStrictEqual(EMPTY_HISTORY);
        });

        if (!lonePairLinkMoves(angle)) {
          it("row-geometry: the frame keeps every opened object's literal record exactly, and the cancel restores the exact opened drawing", () => {
            const { kept, opened } = frameRecords();
            expect(kept).toStrictEqual(opened);
            expect(record().held.afterCancel.pages).toStrictEqual(record().installed.document.pages);
          });
        } else {
          // The held frame (the preview itself) and the restored link after cancel both keep lp on O.
          const observed: { frame?: unknown; opened?: unknown } = {};
          beforeAll(() => {
            observed.frame = storedLonePairAtomId(preview().frames[0]!);
            observed.opened = storedLonePairAtomId(record().installed.document);
          });
          // Used to pin LONE_PAIR_DEFECT (the held frame moved lp's stored link from O to C); the stored link wins.
          it(`${LONE_PAIR_DEFECT} (fixed) | live-preview frame keeps the lone pair on O | ${angle}°`, () => {
            expect(observed.opened).toBe("o");
            expect(observed.frame).toBe(observed.opened);
          });
          it(`${LONE_PAIR_DEFECT} | live-preview cancel | Escape restores the opened lone-pair atom after a live bond preview | ${angle}°`, () => {
            expect(lonePairAtomId(record().held.afterCancel)).toBe(lonePairAtomId(record().installed.document));
          });
        }
      });
    }
  });

  describe("initial-document", () => {
    registers("initial-document", "session-admission", "owners", "live-links", "literal-sums", "identity");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("initial-document", angle);
        const admission = () => admissionOfResult(resultOf("initial-document", angle));

        it("session-admission: the mounted first tab shows the fixture's normalized drawing with empty Undo and Redo and no session read", () => {
          const result = admission();
          expect(result.sessionCalls).toBe(0);
          expect(result.sessionState).toBe(sessionStateOf({
            tabs: [result.drawingBefore.title], activeTab: result.drawingBefore.title, file: { dirty: false, path: null }, history: EMPTY_HISTORY
          }));
          // The expectation is the fixture's own literal view, not a second run of the mount's normalizer;
          // lp's stored atom id is judged apart below.
          expect(viewWithoutLonePairAtom(result.drawingAfter)).toStrictEqual(viewWithoutLonePairAtom(result.drawingBefore));
        });

        it("owners: every mark's committed owner and stored link are the fixture's (lp judged apart)", () => {
          const result = admission();
          expect(ownersWithout(ownerTriples(result.drawingAfter), ["lp"])).toStrictEqual(ownersWithout(ownerTriples(result.drawingBefore), ["lp"]));
        });

        it("owners: the lone pair lp is still there with every field but its stored atom id, and its committed owner, unchanged", () => {
          const result = admission();
          expect(lonePairWithoutAtom(result.drawingAfter)).toStrictEqual(lonePairWithoutAtom(result.drawingBefore));
          expect(lonePairOwner(result.drawingAfter)).toStrictEqual(lonePairOwner(result.drawingBefore));
        });

        if (angle === 0 || angle === 37) {
          it("owners: the lone pair lp keeps its committed owner and stored link", () => {
            const result = admission();
            expect(ownerTriples(result.drawingAfter).get(markKey("p", "lp"))).toStrictEqual(ownerTriples(result.drawingBefore).get(markKey("p", "lp")));
          });
        } else {
          const observed: { after?: string; before?: string } = {};
          beforeAll(() => {
            const result = admission();
            observed.after = lonePairAtomId(result.drawingAfter);
            observed.before = lonePairAtomId(result.drawingBefore);
          });
          // Used to pin LONE_PAIR_DEFECT (admission moved lp's stored link from O to C); the stored link wins.
          it(`${LONE_PAIR_DEFECT} (fixed) | initial-document keeps the lone pair on O | ${angle}°`, () => {
            expect(observed.before).toBe("o");
            expect(observed.after).toBe(observed.before);
          });
        }

        it("live-links and literal-sums: the admitted drawing's links name live atoms and its stored shares are their sums", () => {
          expect(liveLinkFailures(admission().drawingAfter)).toStrictEqual([]);
          expect(literalSumFailures(admission().drawingAfter)).toStrictEqual([]);
        });

        it("identity: A and B read back from regenerated molfiles of the admitted drawing", () => {
          const identities = drawingIdentities(admission().drawingAfter);
          expect(identities.actual).toStrictEqual(identities.expected);
        });
      });
    }
  });

  describe("tab-restore", () => {
    registers("tab-restore", "session-admission", "owners", "live-links", "literal-sums", "identity");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("tab-restore", angle);
        const admission = () => admissionOfResult(resultOf("tab-restore", angle));
        const record = () => recorded(records.tabRestore, platform, angle);

        it("a reversible text edit is parked, another tab is shown, and the original tab is activated again", () => {
          expect(textRecordsIn(record().parked).map(text => text.text)).toStrictEqual(["note"]);
          expect(record().parkedHistory).toStrictEqual({ canUndo: "true", canRedo: "false" });
          expect(record().otherTab).toStrictEqual({ title: "Untitled", objects: 0, history: EMPTY_HISTORY });
        });

        it("session-admission: the reactivated tab shows its exact parked drawing and history, with no session read", () => {
          const result = admission();
          expect(result.sessionCalls).toBe(0);
          expect(result.sessionState).toBe(sessionStateOf({
            tabs: [record().displayName, "Untitled"], activeTab: record().displayName, file: { dirty: true, path: record().path },
            history: { canUndo: "true", canRedo: "false" }
          }));
          expect(result.drawingAfter.pages).toStrictEqual(result.drawingBefore.pages);
        });

        it("session-admission: Undo in the reactivated tab removes the parked text edit", () => {
          expect(record().afterUndo.pages).toStrictEqual(record().installed.document.pages);
          expect(record().historyAfterUndo).toStrictEqual({ canUndo: "false", canRedo: "true" });
        });

        it("owners: every mark's committed owner and stored link are those of the parked drawing", () => {
          expect(ownerTriples(admission().drawingAfter)).toStrictEqual(ownerTriples(admission().drawingBefore));
        });

        it("live-links and literal-sums: the reactivated drawing's links name live atoms and its stored shares are their sums", () => {
          expect(liveLinkFailures(admission().drawingAfter)).toStrictEqual([]);
          expect(literalSumFailures(admission().drawingAfter)).toStrictEqual([]);
        });

        it("identity: A and B read back from regenerated molfiles of the reactivated drawing", () => {
          const identities = drawingIdentities(admission().drawingAfter);
          expect(identities.actual).toStrictEqual(identities.expected);
        });
      });
    }
  });

  describe("session-restore", () => {
    registers("session-restore", "session-admission", "owners", "live-links", "literal-sums", "identity");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("session-restore", angle);
        const admission = () => admissionOfResult(resultOf("session-restore", angle));
        const record = () => recorded(records.sessionRestore, platform, angle);

        it("session-admission: startup restore reads the session once and admits its tab clean with empty Undo and Redo", () => {
          const result = admission();
          expect(result.sessionCalls).toBe(1);
          expect(result.sessionState).toBe(sessionStateOf({
            tabs: [record().displayName], activeTab: record().displayName, file: { dirty: false, path: null }, history: EMPTY_HISTORY
          }));
          expect(record().status).toBe(`Restored last session — ${record().displayName}`);
        });

        it("session-admission: the restored drawing is the decoded saved document, its literal mark fields preserved", () => {
          const result = admission();
          expect(storedMarkView(result.drawingAfter)).toStrictEqual(storedMarkView(result.drawingBefore));
        });

        it("owners: every mark's committed owner and stored link are those of the saved document", () => {
          expect(ownerTriples(admission().drawingAfter)).toStrictEqual(ownerTriples(admission().drawingBefore));
        });

        it("live-links and literal-sums: the restored drawing's links name live atoms and its stored shares are their sums", () => {
          expect(liveLinkFailures(admission().drawingAfter)).toStrictEqual([]);
          expect(literalSumFailures(admission().drawingAfter)).toStrictEqual([]);
        });

        it("identity: A and B read back from regenerated molfiles of the restored drawing", () => {
          const identities = drawingIdentities(admission().drawingAfter);
          expect(identities.actual).toStrictEqual(identities.expected);
        });
      });
    }
  });

  describe("refused-restore", () => {
    registers("refused-restore", "session-admission", "refusal-message", "unchanged-history");
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${angle}°`, () => {
        runRow("refused-restore", angle);
        const refusal = () => refusalOfResult(resultOf("refused-restore", angle));
        const record = () => recorded(records.refusedRestore, platform, angle);

        it("the legacy file: B is neutral ethane b_mol at (420, 350) and (442, 350), and the + is a plain point at (410, 350)", () => {
          const document = record().file.document;
          const b = moleculeOf(document, B_ID);
          expect(b.atoms.map(atom => ({ x: atom.x, y: atom.y, formalCharge: atom.formalCharge, markCharge: atom.markCharge })))
            .toStrictEqual([{ x: 420, y: 350, formalCharge: 0, markCharge: undefined }, { x: 442, y: 350, formalCharge: 0, markCharge: undefined }]);
          const mark = storedMarkRecord(document, record().file.markId);
          expect(mark.anchor).toStrictEqual({ kind: "point", point: STEAL_CENTER });
          expect(Object.hasOwn(mark, "atomAssociation")).toBe(false);
          expect({ x: mark.x, y: mark.y }).toStrictEqual({ x: STEAL_CENTER.x - Number(mark.width) / 2, y: STEAL_CENTER.y - Number(mark.height) / 2 });
          expect(document.selection.objectIds).toStrictEqual([]);
          expect(workflow.committedElectronMarkAssignments(document.pages[0]!).anchorByMarkId.get(record().file.markId)?.objectId).toBe(B_ID);
          // The same facts as literals, independent of the fixture's constants: a +1 charge mark whose
          // point anchor and frame center are both (410, 350).
          expect({ markKind: mark.markKind, charge: mark.charge }).toStrictEqual({ markKind: "charge", charge: 1 });
          expect(mark.anchor).toStrictEqual({ kind: "point", point: { x: 410, y: 350 } });
          expect({ x: Number(mark.x) + Number(mark.width) / 2, y: Number(mark.y) + Number(mark.height) / 2 }).toStrictEqual({ x: 410, y: 350 });
        });

        it("session-admission: the file opened after an empty mount stores B neutral while the committed reader credits B", () => {
          const admission = record().admission;
          expectDeclaredObservation("refused-restore", refusal(), admission);
          expect(record().emptyMount.document.pages[0]!.objects).toStrictEqual([]);
          expect(record().emptyMount.file).toStrictEqual({ dirty: false, path: undefined });
          expect(admission.sessionCalls).toBe(0);
          expect(admission.sessionState).toBe(sessionStateOf({
            tabs: [record().displayName], activeTab: record().displayName, file: { dirty: false, path: record().path }, history: EMPTY_HISTORY
          }));
          const opened = admission.drawingAfter;
          expect(storedMoleculeRecord(opened, B_ID)).toStrictEqual(storedMoleculeRecord(admission.drawingBefore, B_ID));
          expect(moleculeOf(opened, B_ID).atoms.map(atom => atom.formalCharge)).toStrictEqual([0, 0]);
          expect(storedMarkRecord(opened, record().file.markId)).toStrictEqual(storedMarkRecord(admission.drawingBefore, record().file.markId));
          expect(workflow.committedElectronMarkAssignments(opened.pages[0]!).anchorByMarkId.get(record().file.markId)?.objectId).toBe(B_ID);
        });

        it("the shifted probe places the new atom on the + and the commit check refuses the bond, naming b_mol", () => {
          expect(record().placement.nearest).toBeLessThan(0.5);
          expect(record().modelRefusals).toHaveLength(1);
          expect(record().modelRefusals[0]).toMatch(refusedFor("draw this bond", B_ID));
        });

        it("the committed normal form credits B's first atom a0 with +1 before the placement and 0 once the candidate is normalized", () => {
          expect(firstAtomCredit(workflow.committedNormalForm(record().installed.document))).toStrictEqual({ id: "a0", formalCharge: 1, markCharge: 1 });
          expect(firstAtomCredit(workflow.committedNormalForm(record().placement.next))).toStrictEqual({ id: "a0", formalCharge: 0, markCharge: 0 });
        });

        it("the commit check names the charge a0 would lose (describeMoleculeChemistryChange, commitChemistryGuard.ts:371-381)", () => {
          expect(record().modelRefusals).toStrictEqual([B_CHARGE_LOSS]);
        });

        it("the mounted press at the shifted probe shows the provisional standalone bond", () => {
          expect(record().tool).toBe("tool.bond");
          expect(record().provisionalId).toBeDefined();
          expect(moleculeOf(record().pressed, record().provisionalId!).bonds).toHaveLength(1);
          expect(objectIdsIn(record().pressed)).toStrictEqual([...objectIdsIn(record().installed.document), record().provisionalId]);
          const atoms = (molecule: MoleculeObject) => molecule.atoms.map(atom => ({ element: atom.element, x: atom.x, y: atom.y }));
          expect(atoms(moleculeOf(record().pressed, record().provisionalId!)))
            .toStrictEqual(atoms(addedMolecule(record().installed.document, record().placement.next)));
          const provisional = moleculeOf(record().pressed, record().provisionalId!);
          const modelled = addedMolecule(record().installed.document, record().placement.next);
          const bonds = (molecule: MoleculeObject) => molecule.bonds.map(bond => ({
            id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order
          }));
          expect(bonds(provisional).map(bond => bond.order)).toStrictEqual(["single"]);
          expect(bonds(provisional)).toStrictEqual(bonds(modelled));
          // The press installs its frame through replacePresentDocument, which normalizes it
          // (normalizeCommittedDocument, MainWindow.tsx:3515); the identity is compared at that same stage,
          // the candidate's committed normal form, where the new atom carries the loose + taken from B.
          const normalized = moleculeOf(workflow.committedNormalForm(record().placement.next), modelled.id);
          expect(regeneratedIdentity(rdkit(), provisional)).toStrictEqual(regeneratedIdentity(rdkit(), normalized));
        });

        it("refusal-message: the release reports the refusal to draw the bond because of b_mol", () => {
          expect(refusal().message).toMatch(refusedFor("draw this bond", B_ID));
          expect(refusal().message).toBe(B_CHARGE_LOSS);
        });

        it("unchanged-history: the refusal puts back the exact starting drawing with Undo and Redo unchanged", () => {
          const result = refusal();
          expect(result.historyUnchanged).toBe(true);
          expect(record().historyBefore).toStrictEqual(EMPTY_HISTORY);
          expect(record().historyAfter).toStrictEqual(EMPTY_HISTORY);
          expect(result.after).toBeDefined();
          expect(result.after!.pages).toStrictEqual(result.before.pages);
        });
      });
    }
  });

  describe("refused-restore with an existing Redo entry (not a registry row)", () => {
    const observed: { value?: RetainedRedoRefusal } = {};
    beforeAll(async () => { observed.value = await refuseWithRetainedRedo(platform); });
    const run = () => {
      if (!observed.value) throw new TypeError("The retained-history refusal did not run");
      return observed.value;
    };

    it("the tab starts at the opened drawing with a Redo entry and the loose + stored as the file stores it", () => {
      const result = run();
      expect(textRecordsIn(result.afterText).map(text => text.text)).toStrictEqual(["note"]);
      expect(result.before.pages).toStrictEqual(result.installed.pages);
      expect(result.historyBefore).toStrictEqual({ canUndo: "false", canRedo: "true" });
      const mark = storedMarkRecord(result.before, result.file.markId);
      expect(mark.anchor).toStrictEqual({ kind: "point", point: STEAL_CENTER });
      expect(Object.hasOwn(mark, "atomAssociation")).toBe(false);
      expect(result.placement.nearest).toBeLessThan(0.5);
    });

    it("the loose + triggers the same chemistry refusal, in the commit check and on the status line", () => {
      const result = run();
      expect(result.modelRefusals).toStrictEqual([B_CHARGE_LOSS]);
      expect(result.status).toBe(B_CHARGE_LOSS);
    });

    it("the refusal puts back the exact starting drawing and keeps the Redo entry", () => {
      const result = run();
      expect(result.after.pages).toStrictEqual(result.before.pages);
      expect(result.historyAfter).toStrictEqual({ canUndo: "false", canRedo: "true" });
    });

    it("the retained Redo entry still works after the refusal: Redo restores the exact text snapshot", () => {
      const result = run();
      expect(result.redoStatus).toBe("Redid document change");
      expect(result.afterRedo.pages).toStrictEqual(result.afterText.pages);
      expect(result.historyAfterRedo).toStrictEqual({ canUndo: "true", canRedo: "false" });
    });
  });

  it("ran exactly this suite's eleven rows at 0°, 37°, 90° and 180°", () => {
    // Static over the ids and angles: each row's own tests fail in resultOf if its setup did not run.
    expect([...scheduled].sort()).toStrictEqual(HISTORY_IDS.flatMap(id => ELECTRON_MARK_ANGLES.map(angle => resultKey(id, angle))).sort());
  });
});

describe("this suite's checks", () => {
  it("every row declares exactly the checks this suite runs for it", () => {
    for (const id of HISTORY_IDS) {
      expect([...(registeredChecks.get(id) ?? [])].sort(), id).toStrictEqual([...ELECTRON_MARK_PRODUCERS[id].checks].sort());
    }
  });
});

// ---------------------------------------------------------------------------------------------------
// Stage 4 handoff
// ---------------------------------------------------------------------------------------------------

/**
 * Where stage 4 registers each of these rows when `prepareDocumentCommit` and the history installs take
 * a required `ElectronMarkProducerId` (no production signature changes now). Each independent history
 * boundary is named at its entry in MainWindow, as it is called today. M-01c3 registers the copy and
 * import boundaries.
 */
const STAGE_4_REGISTRATION: Readonly<Record<HistoryProducerId, readonly string[]>> = {
  "save-open": [
    "resetDocumentHistory: installDocumentHistory(createDocumentHistory(normalizeCommittedDocument(admitParsedDocument(...), { preserveElectronMarks: true })))",
    "native Save: documentForFlush, then createNativeSavePayload (the shared codec)"
  ],
  "first-commit": ["prepareDocumentCommit, reached by commitDocumentHistoryFrom's \"Edit Text\" commit (TEXT_EDIT)"],
  cancel: ["replacePresentDocument (the canceled placement puts its start document back)"],
  undo: ["restoreDocumentHistory(\"undo\")"],
  redo: ["restoreDocumentHistory(\"redo\")"],
  export: ["the CDXML export boundary: exportToTabRef.current → createDialogExportResult → exportPhase4Cdxml", "the shared codec: exportDocumentToCdxmlText"],
  "live-preview": ["replacePresentDocument (each held placement frame)"],
  "initial-document": ["MainWindow mount: createDocumentHistory(normalizeCommittedDocument(toEngineDocument(initialDocument)))"],
  "tab-restore": ["installDocumentTab: installDocumentHistory(snapshot.history, true)"],
  "session-restore": [
    "startup session restore: createDocumentHistory(normalizeCommittedDocument(admitParsedDocument(resolved.document), { preserveElectronMarks: true })), installed by installDocumentTab"
  ],
  "refused-restore": ["commitDocumentHistoryFrom's refusal branch: installDocumentHistory(... present: startDocument)"]
};

/**
 * Registration sites with no stage 1 row id of their own. The four history installs into a tab that is
 * not showing are named as they are today; the refactor lane's package S3-02-parked-tab-write gives
 * them one shared function, writeParkedTabHistory, before stage 4 is written, so stage 4 registers
 * there if it exists by then and at these four sites if it does not. Save's and export's draft
 * normalization is documentForFlush, whose atom-label branch calls
 * normalizeCommittedDocument(finishedAtomLabelDraft(...).document).
 */
const STAGE_4_UNNUMBERED_SITES = {
  parkedTabWrites: {
    shared: "writeParkedTabHistory (S3-02-parked-tab-write), when present",
    sites: ["applyPageSizeToTabRef.current", "applySpacingRef.current", "fixAtomProblemRef.current", "applyConditionsRef.current"]
  },
  draftNormalization: "documentForFlush: normalizeCommittedDocument(finishedAtomLabelDraft(...).document)"
} as const;

describe("the stage 4 handoff", () => {
  it("names a registration site for each of this suite's rows and the sites without a row id", () => {
    expect(Object.keys(STAGE_4_REGISTRATION).sort()).toStrictEqual([...HISTORY_IDS].sort());
    for (const id of HISTORY_IDS) expect(STAGE_4_REGISTRATION[id].length, id).toBeGreaterThan(0);
    expect(STAGE_4_UNNUMBERED_SITES.parkedTabWrites.sites).toHaveLength(4);
  });
});
