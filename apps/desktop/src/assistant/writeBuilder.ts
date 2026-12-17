import { objectAnchors, RequestWriteError, resolveScopedObject, type PageObjectLocation } from "@chemdraft/plugin-host";
import {
  applyPatch, DocumentObjectSchema, type Anchor, type ChemDraftDocument,
  type DocumentObject, type DocumentPatch, type MoleculeObject, type NativeTextStyle
} from "@chemdraft/chem-core";
import {
  buildTableObject, createNativeTextObject, layoutReactionSchemeAsync, nextObjectId,
  nativeTextObjectSizeForText, documentDrawingDefaults,
  nativeAtomLabelReading, nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles,
  normalizeNativeMoleculeGeometry, defaultNativeMoleculeTransform, type ReactionAlignmentWarning
} from "@chemdraft/document-workflow-core";
import { nativeMoleculeRings } from "@chemdraft/layout-engine";
import { assistantDocumentContentUnchanged } from "./historyPort";
import { assertCanonical, inspectSmiles } from "../plugins/requestWrites/structureIdentity";
export { assertCanonical, inspectMolecule, inspectSmiles } from "../plugins/requestWrites/structureIdentity";
import { RESERVED_PLUGIN_OBJECT_IDS } from "../plugins/reservedObjectIds";
import {
  assistantScope, recordAssistantInsertions, requireDocument, PAGE_GROWTH_UNANSWERED,
  type AssistantToolContext, type AssistantPageGrowth
} from "./AssistantToolContext";
import {
  ASSISTANT_MARGIN, RELATIVE_GAP, choosePagePlacements, objectRect, pageContentRect, relativeRect, unionRects,
  type RelativeSide, type PagePlacements
} from "./placement";
import { toolSchemas, type ToolInput } from "./tools/schemas";

export interface AssistantWrite {
  patch: DocumentPatch; summary: string; warnings: string[];
  alignmentWarnings?: ReactionAlignmentWarning[];
  /** Input SMILES keyed by the actual new molecule id, checked again after patch normalization. */
  expectedSmiles?: ReadonlyMap<string, string>;
  /** Captured before preparation; also checked inside the desktop write gate. */
  checkPreconditions?: (document: ChemDraftDocument) => void;
  pageGrowth?: AssistantPageGrowth & { items: { objectIds: string[]; label: string }[] };
}

export const PAGE_GROWTH_DECLINED = "declined: the user chose not to enlarge the page";

/** Snapshot content, including page membership, before any asynchronous preparation. */
export function captureWritePreconditions(document: ChemDraftDocument, objectIds: readonly string[],
  anchoredAction?: string, additionalIds: readonly string[] = []): (latest: ChemDraftDocument) => void {
  const dependencies = new Set([...objectIds, ...additionalIds]);
  const content = (current: ChemDraftDocument) => JSON.stringify(current.pages.flatMap(page =>
    page.objects.filter(object => dependencies.has(object.id)).map(object => ({ pageId: page.id, object }))));
  const baseline = content(document);
  const check = (latest: ChemDraftDocument) => {
    if (content(latest) !== baseline) {
      throw new RequestWriteError("stale", "The document changed while the assistant prepared this write; read it again and retry.");
    }
    if (anchoredAction) for (const id of objectIds) refuseAnchoredObjects(latest, id, anchoredAction);
  };
  check(document);
  return check;
}
export function scopeRefusal(context: AssistantToolContext, ids: readonly string[]) {
  const scope = assistantScope(context);
  const id = ids.find(id => !scope.has(id));
  return id ? { refused: true as const, reason: `${id} was not selected when you sent the request` } : undefined;
}
/** The one object lookup for assistant tools: by the Send-time selection page, never the first
 * same-id object in page order (AGENTS.md section 7). An id that is not selected resolves only when
 * it is unique in the document; an ambiguous one is refused with the pages it names. */
export function findObject(context: AssistantToolContext, document: ChemDraftDocument, id: string): PageObjectLocation {
  return resolveScopedObject(document, id, context.getSelectionPagesAtSend?.(), "the assistant's document");
}

async function buildMolecule(context: AssistantToolContext, smiles: string): Promise<MoleculeObject> {
  await inspectSmiles(context, smiles); // cap before expensive depiction
  const result = await context.chemistry.structureFromSmiles({ smiles, origin: context.plugin.name });
  if (!result.available || !result.built) throw new Error(result.reason);
  const object = DocumentObjectSchema.parse(result.object);
  if (object.type !== "molecule") throw new Error("The structure builder did not return a molecule.");
  await assertCanonical(context, object, smiles);
  return object;
}

/** A typed native label, with the same literal-atom semantics and warnings as the canvas. */
function buildGroup(document: ChemDraftDocument, label: string): MoleculeObject {
  const reading = nativeAtomLabelReading(label, { bonded: false, typed: true });
  if (!["group", "spelled", "formula"].includes(reading.kind)) {
    throw new Error(`Unknown standalone group label "${label}". Use an abbreviation or condensed formula such as CH3, Me, Ph, Boc, OTs or OMe; placeholders and bare element symbols are not groups.`);
  }
  const atoms = [{ id: "atom_001", element: label, x: 0, y: 0, formalCharge: 0, labelLiteral: true }];
  return normalizeNativeMoleculeGeometry({
    id: "group", type: "molecule", x: 0, y: 0, width: 0, height: 0, rotation: 0,
    transform: { ...defaultNativeMoleculeTransform },
    style: { ...documentDrawingDefaults(document).objectStyle, source: "chemdraft-native-drawing" },
    compatibility: { sourceFormat: "chemdraft-native", warnings: [], unknown: {} },
    structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, []),
    chemistry: nativeSingleBondGraphMetadata(atoms, []), atoms, bonds: [], superatoms: [], rGroups: []
  });
}

/** Validate the entire batch immutably before invoking the transaction. */
export async function applyAssistantWrite(context: AssistantToolContext, built: AssistantWrite) {
  const document = requireDocument(context);
  built.checkPreconditions?.(document);
  if (built.patch.op !== "batch" || built.patch.patches.length === 0 || built.patch.patches.length > 256) {
    throw new Error("An assistant write must contain 1..256 operations in one flat batch.");
  }
  let patch: Extract<DocumentPatch, { op: "batch" }> = built.patch;
  const validated = applyPatch(document, built.patch, { now: context.now() });
  // Replacement, movement, restyling and cleanup use the same check as insertion plans.
  if (!built.pageGrowth) {
    const pages = context.planPageGrowth(document, validated);
    const growth = pages[0];
    if (growth) built = { ...built, pageGrowth: { ...growth, pages, description: "This content", itemCount: 1, items: [] } };
  }
  for (const [id, smiles] of built.expectedSmiles ?? []) {
    const { object } = findObject(context, validated, id);
    if (object.type !== "molecule") throw new Error(`Expected molecule ${id}.`);
    await assertCanonical(context, object, smiles);
  }
  let declined: string[] = [];
  let declineReason = PAGE_GROWTH_DECLINED;
  let summary = built.summary;
  if (built.pageGrowth) {
    context.signal?.throwIfAborted();
    const accepted = await context.confirmPageGrowth(built.pageGrowth, context.signal);
    context.signal?.throwIfAborted();
    // Keep Page Size commits the original placement. Timeout/cancellation retains the existing
    // assistant refusal behaviour and never turns an unanswered question into an insertion.
    if (accepted !== true && accepted !== false) {
      declineReason = accepted.reason;
      declined = built.pageGrowth.items.length ? built.pageGrowth.items.map(item => item.label) : ["This content"];
      const ids = new Set(built.pageGrowth.items.flatMap(item => item.objectIds));
      patch = { op: "batch", patches: built.pageGrowth.items.length
        ? patch.patches.filter(op => op.op !== "addObject" || !ids.has(op.object.id)) : [] };
    }
  }
  // The pinned tab may close or a user may edit while chemistry is awaited. Never apply a stale plan.
  const latest = requireDocument(context);
  built.checkPreconditions?.(latest);
  if (latest !== document && !assistantDocumentContentUnchanged(document, latest)) {
    throw new RequestWriteError("stale", "The document changed while the assistant prepared this write; read it again and retry.");
  }
  const result = patch.patches.length ? await context.write(patch, context.signal, built.checkPreconditions, built.expectedSmiles) : { objectIds: [] };
  if (result.pageSpaceUnanswered) {
    declined = ["This content"];
    declineReason = PAGE_GROWTH_UNANSWERED;
  }
  if (declined.length) {
    const count = result.pageSpaceUnanswered ? 0 : patch.patches.length;
    summary = `Inserted ${count} fitting objects; ${declineReason}: ${declined.join(", ")}.`;
  }
  const inserted = patch.patches.filter(patch => patch.op === "addObject" || patch.op === "addAnnotation");
  if (inserted.length) {
    const insertedIds = new Set(inserted.map(patch => patch.op === "addObject" ? patch.object.id : patch.annotation.id));
    // The host may rebase ids. Its returned ids are authoritative; update-only calls never widen scope.
    recordAssistantInsertions(context, result.objectIds.filter(id => insertedIds.has(id) || !document.pages.some(page => page.objects.some(object => object.id === id))));
  }
  return { objectIds: result.objectIds, summary, warnings: built.warnings,
    ...(built.alignmentWarnings ? { alignmentWarnings: built.alignmentWarnings } : {}),
    ...(declined.length ? { declined, reason: declineReason } : {}) };
}

/** Translate coordinates, preserving all chemistry. Anchored chemistry is refused separately. */
export function translateObject<T extends DocumentObject>(object: T, dx: number, dy: number): T {
  const point = <P extends { x: number; y: number }>(p: P): P => ({ ...p, x: p.x + dx, y: p.y + dy });
  const anchor = (a: Anchor): Anchor => a.kind === "point" && a.point ? { ...a, point: point(a.point) } : a;
  let translated: DocumentObject = { ...object, x: object.x + dx, y: object.y + dy };
  switch (object.type) {
    case "molecule": translated = { ...translated, atoms: object.atoms.map(point) } as MoleculeObject; break;
    case "reaction-arrow": translated = { ...object, x: translated.x, y: translated.y, start: anchor(object.start), end: anchor(object.end) }; break;
    case "mechanism-arrow": translated = { ...object, x: translated.x, y: translated.y,
      source: anchor(object.source), target: anchor(object.target), controlPoints: object.controlPoints.map(point) }; break;
    case "graphic": {
      const data = { ...object.data };
      for (const key of ["lineStart", "lineEnd", "pathControlPoint", "arcCenter"] as const) {
        if (data[key]) data[key] = point(data[key]!);
      }
      if (data.pathNodes) data.pathNodes = data.pathNodes.map(node => ({ ...node,
        point: point(node.point), ...(node.inControl ? { inControl: point(node.inControl) } : {}),
        ...(node.outControl ? { outControl: point(node.outControl) } : {})
      }));
      if (data.freehandPoints) data.freehandPoints = data.freehandPoints.map(point);
      delete data.cachedFreehandPathD; delete data.cachedFreehandPathRevision;
      translated = { ...object, x: translated.x, y: translated.y, data }; break;
    }
  }
  return translated as T;
}
function nativeTextStyle(style: ToolInput<"insert_text">["style"] = {}): Partial<NativeTextStyle> {
  const { bold, italic, ...rest } = style;
  return { ...rest, ...(bold === undefined ? {} : { fontWeight: bold ? 700 : 400 }),
    ...(italic === undefined ? {} : { fontStyle: italic ? "italic" : "normal" }) };
}
function freshObjects(document: ChemDraftDocument, objects: readonly DocumentObject[]) {
  return objects.map(object => {
    const id = nextObjectId(document, object.type === "molecule" ? "mol_assistant" : "assistant", RESERVED_PLUGIN_OBJECT_IDS);
    RESERVED_PLUGIN_OBJECT_IDS.add(id);
    return { ...object, id };
  });
}
function assistantText(document: ChemDraftDocument, text: string, style: Partial<NativeTextStyle> = {}) {
  const object = createNativeTextObject(document, { x: 0, y: 0 }, text, { ...documentDrawingDefaults(document).textStyle, ...style });
  // Wrap captions at the content width, never at the outer paper edge. Only text boxes reflow;
  // molecule geometry and the document's bond length are untouched.
  const maxWidth = pageContentRect(document.pages[0]!).width;
  const size = nativeTextObjectSizeForText(text, object.style, { maxWidth });
  // Text measurement rounds to hundredths; a fractional paper width must remain the ceiling.
  return { ...object, ...size, width: Math.min(size.width, maxWidth) };
}
/** `relative.anchor` is already resolved on `pageId` by findObject; it is never looked up again by id. */
function placement(context: AssistantToolContext, objects: readonly DocumentObject[], pageId?: string,
  relative?: { anchor: DocumentObject; side: RelativeSide }, exclude: readonly string[] = []) {
  const document = requireDocument(context);
  const page = pageId ? document.pages.find(page => page.id === pageId)! : document.pages[0]!;
  const bounds = unionRects(objects.map(objectRect));
  const preferred = relative ? relativeRect(bounds, objectRect(relative.anchor), relative.side) : undefined;
  const placed = choosePagePlacements({ page, sizes: [bounds], occupied: page.objects.filter(object => !exclude.includes(object.id)).map(objectRect),
    viewport: context.getViewportRect?.(context.tabId), preferred, ...(relative ? { gap: RELATIVE_GAP } : {}) });
  return { page, plan: placed,
    objects: objects.map(object => translateObject(object, placed.rects[0]!.x - bounds.x, placed.rects[0]!.y - bounds.y)) };
}
function insertWrite(pageId: string, objects: DocumentObject[], summary: string, warnings: string[], expectedSmiles?: ReadonlyMap<string, string>): AssistantWrite {
  return { patch: { op: "batch", patches: objects.map(object => ({ op: "addObject", pageId, object })) },
    summary, warnings, ...(expectedSmiles ? { expectedSmiles } : {}) };
}

/** Hold both fitting and non-fitting insertions until the single host confirmation settles. */
function insertionPlan(context: AssistantToolContext, document: ChemDraftDocument, write: AssistantWrite, plan: PagePlacements,
  pageId: string, cells: DocumentObject[][], labels: string[], description: string): AssistantWrite {
  // Text SVG can paint beyond a constrained stored frame. Include those cells in the same
  // decision/timeout grouping, measuring through the shared check rather than a second bounds rule.
  const measured = context.planPageGrowth(document, applyPatch(document, write.patch)).find(page => page.pageId === pageId);
  const ids = new Set(measured?.objectIds);
  const nonFitting = [...new Set([...plan.nonFitting, ...cells.flatMap((cell, index) => cell.some(object => ids.has(object.id)) ? [index] : [])])];
  const page = document.pages.find(page => page.id === pageId)!;
  const requiredSize = plan.requiredSize || measured ? {
    width: Math.max(page.width, plan.requiredSize?.width ?? 0, measured?.width ?? 0),
    height: Math.max(page.height, plan.requiredSize?.height ?? 0, measured?.height ?? 0)
  } : undefined;
  return { ...write,
    checkPreconditions: requiredSize ? latest => {
      if (!assistantDocumentContentUnchanged(document, latest)) {
        throw new RequestWriteError("stale", "The document changed while the assistant prepared this write; read it again and retry.");
      }
    } : undefined,
    ...(requiredSize ? { pageGrowth: { pageId, ...requiredSize, description, itemCount: nonFitting.length,
      items: nonFitting.map(index => ({ objectIds: cells[index]!.map(object => object.id), label: labels[index]! })) } } : {}) };
}

export async function buildInsertStructures(context: AssistantToolContext, raw: unknown): Promise<AssistantWrite> {
  const input = toolSchemas.insert_structures.parse(raw);
  const document = requireDocument(context);
  const page = document.pages[0]!;
  const sourceMolecules: MoleculeObject[] = [];
  for (const item of input.items) {
    if (item.kind === "molecule") sourceMolecules.push(await buildMolecule(context, item.smiles));
    if (item.kind === "group") sourceMolecules.push(buildGroup(document, item.label));
  }
  const columns = input.arrangement === "row" ? input.items.length : Math.ceil(Math.sqrt(input.items.length));
  let moleculeIndex = 0;
  const cells = input.items.map(item => {
    if (item.kind === "text") return freshObjects(document, [assistantText(document, item.text, nativeTextStyle(item.style))]);
    const molecule = sourceMolecules[moleculeIndex++]!;
    const bounds = objectRect(molecule);
    const cell: DocumentObject[] = [translateObject(molecule, -bounds.x, -bounds.y)];
    if (item.kind === "molecule" && item.label) {
      const label = assistantText(document, item.label);
      cell.push({ ...label, x: (bounds.width - label.width) / 2, y: bounds.height + 8 });
    }
    return freshObjects(document, cell);
  });
  const placed = arrangeCells(context, cells, page.id, columns);
  const expected = new Map(input.items.flatMap((item, index) => item.kind === "molecule"
    ? [[cells[index]![0]!.id, item.smiles] as const] : []));
  const labels = input.items.map((item, index) => item.kind === "text" ? item.text.slice(0, 80) : item.label ?? cells[index]![0]!.id);
  const needsRoom = placed.plan.nonFitting.map(index => input.items[index]!);
  const first = needsRoom[0];
  const description = needsRoom.length === 1
    ? first!.kind !== "text" ? first!.label ?? "This molecule" : "This text"
    : needsRoom.length <= 3 && needsRoom.every(item => item.kind !== "text" && item.label)
      ? needsRoom.map(item => item.kind !== "text" ? item.label : "").join(", ")
      : `These ${needsRoom.length} structures`;
  return insertionPlan(context, document, insertWrite(placed.page.id, placed.objects,
    `Inserted ${sourceMolecules.length} molecules and ${placed.objects.length - sourceMolecules.length} text objects`,
    sourceMolecules.flatMap(molecule => molecule.chemistry?.warnings?.map(warning => warning.message) ?? []), expected),
  placed.plan, placed.page.id, cells, labels, description);
}
function arrangeCells(context: AssistantToolContext, cells: DocumentObject[][], pageId: string, columns: number, exclude: readonly string[] = []) {
  const page = requireDocument(context).pages.find(page => page.id === pageId)!;
  const bounds = cells.map(cell => unionRects(cell.map(objectRect)));
  const placed = choosePagePlacements({ page, sizes: bounds, columns,
    occupied: page.objects.filter(object => !exclude.includes(object.id)).map(objectRect),
    viewport: context.getViewportRect?.(context.tabId) });
  return { page, plan: placed, objects: cells.flatMap((cell, index) => cell.map(object => translateObject(object,
    placed.rects[index]!.x - bounds[index]!.x, placed.rects[index]!.y - bounds[index]!.y))) };
}

/** Retain nearby centred captions when the caller includes both objects in an arrangement. */
function arrangementCells(objects: DocumentObject[]): DocumentObject[][] {
  const cells: DocumentObject[][] = objects.filter(object => object.type !== "text").map(object => [object]);
  for (const text of objects.filter(object => object.type === "text")) {
    const label = objectRect(text);
    const owner = cells.find(cell => {
      if (cell[0]!.type !== "molecule") return false;
      const molecule = objectRect(cell[0]!);
      const gap = label.y - molecule.y - molecule.height;
      return gap >= -1e-6 && gap <= 12 && Math.abs(label.x + label.width / 2 - molecule.x - molecule.width / 2) < 1;
    });
    if (owner) owner.push(text);
    else cells.push([text]);
  }
  return cells;
}
export async function buildInsertReaction(context: AssistantToolContext, raw: unknown): Promise<AssistantWrite> {
  const input = toolSchemas.insert_reaction.parse(raw);
  const document = requireDocument(context);
  if ([...(input.above ?? []), ...(input.below ?? []), ...(input.reagents ?? []), ...(input.conditions ?? []), input.caption ?? ""].join("").length > 2000) {
    throw new Error("Combined reaction labels exceed the 2000 character text limit.");
  }
  const molecules: MoleculeObject[] = [];
  for (const smiles of [...input.reactants, ...input.products]) molecules.push(await buildMolecule(context, smiles));
  const components = molecules.map(molecule => ({ molecule }));
  const defaults = documentDrawingDefaults(document);
  // The host owns engine loading; this tool passes the injected adapter to the shared planner.
  let alignProduct: Parameters<typeof layoutReactionSchemeAsync>[0]["alignProduct"];
  const layoutWarnings: string[] = [];
  try {
    alignProduct = await context.chemistry.reactionProductAligner?.();
  } catch (error) {
    layoutWarnings.push(`Shared-core orientation unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const scheme = await layoutReactionSchemeAsync({ reactants: components.slice(0, input.reactants.length), products: components.slice(input.reactants.length),
    alignProduct,
    arrowKind: input.arrowKind === "retrosynthetic" ? "retrosynthesis" : input.arrowKind,
    above: [...input.above ?? [], ...input.reagents ?? []], below: [...input.below ?? [], ...input.conditions ?? []],
    caption: input.caption, textStyle: defaults.textStyle,
    anchor: { x: ASSISTANT_MARGIN, y: 200 }, gutter: defaults.bondLengthPx, bondLength: defaults.bondLengthPx, pagePadding: ASSISTANT_MARGIN });
  const fresh = freshObjects(document, scheme.document.pages[0]!.objects);
  const placed = placement(context, fresh);
  // Retrosynthesis swaps visual sides; retain each molecule's actual source identity.
  const smiles = input.arrowKind === "retrosynthetic" ? [...input.products, ...input.reactants] : [...input.reactants, ...input.products];
  const expected = new Map(placed.objects.filter(object => object.type === "molecule").map((object, index) => [object.id, smiles[index]!]));
  const plan = insertionPlan(context, document, insertWrite(placed.page.id, placed.objects, `Inserted a reaction with ${molecules.length} molecules`, [...layoutWarnings, ...scheme.warnings], expected),
    placed.plan, placed.page.id, [fresh], ["this reaction"], "This reaction");
  return { ...plan, alignmentWarnings: scheme.alignmentWarnings };
}
export function buildInsertText(context: AssistantToolContext, raw: unknown): AssistantWrite {
  const input = toolSchemas.insert_text.parse(raw);
  const document = requireDocument(context);
  const anchor = input.relativeTo ? findObject(context, document, input.relativeTo.objectId) : undefined;
  const pageId = anchor?.page.id;
  const textDocument = anchor ? { ...document, pages: [anchor.page] } : document;
  const object = freshObjects(document, [assistantText(textDocument, input.text, nativeTextStyle(input.style))]);
  const placed = placement(context, object, pageId, anchor && { anchor: anchor.object, side: input.relativeTo!.side });
  return insertionPlan(context, document, insertWrite(placed.page.id, placed.objects, "Inserted text", []),
    placed.plan, placed.page.id, [object], [input.text.slice(0, 80)], "This text");
}
export function buildInsertTable(context: AssistantToolContext, raw: unknown): AssistantWrite {
  const { besideObjectId, ...spec } = toolSchemas.insert_table.parse(raw);
  const document = requireDocument(context);
  const newId = (prefix: string) => {
    const id = nextObjectId(document, prefix, RESERVED_PLUGIN_OBJECT_IDS);
    RESERVED_PLUGIN_OBJECT_IDS.add(id);
    return id;
  };
  const id = newId("table_assistant");
  let row = 0;
  let column = 0;
  const localId = (prefix: string) => prefix === "row" ? `${id}-r${++row}` : `${id}-c${++column}`;
  const { object } = buildTableObject(spec, { id, x: 0, y: 0, newId: localId });
  const anchor = besideObjectId ? findObject(context, document, besideObjectId) : undefined;
  const placed = placement(context, [object], anchor?.page.id, anchor && { anchor: anchor.object, side: "right" });
  return insertionPlan(context, document, insertWrite(placed.page.id, placed.objects, "Inserted table", []),
    placed.plan, placed.page.id, [[object]], ["table"], "This table");
}
export async function buildEditStructure(context: AssistantToolContext, raw: unknown): Promise<AssistantWrite> {
  const input = toolSchemas.edit_structure.parse(raw);
  const document = requireDocument(context);
  const { object: old, page } = findObject(context, document, input.objectId);
  if (old.type !== "molecule") throw new Error(`${old.id} is not a molecule.`);
  const checkPreconditions = captureWritePreconditions(document, [old.id], "edit");
  let object = (freshObjects(document, [await buildMolecule(context, input.smiles)])[0]!) as MoleculeObject;
  const warnings: string[] = [];
  if (input.keepPosition) {
    object = translateObject(object, old.x + old.width / 2 - object.x - object.width / 2,
      old.y + old.height / 2 - object.y - object.height / 2);
  } else {
    const placed = placement(context, [object], page.id, undefined, [old.id]);
    object = placed.objects[0] as MoleculeObject;
  }
  return { patch: { op: "batch", patches: [{ op: "removeObject", objectId: old.id }, { op: "addObject", pageId: page.id, object }] },
    summary: `Replaced structure ${old.id}`, warnings, expectedSmiles: new Map([[object.id, input.smiles]]), checkPreconditions };
}

export function buildStyleObjects(context: AssistantToolContext, input: ToolInput<"style_objects">): AssistantWrite {
  const document = requireDocument(context);
  const checkPreconditions = captureWritePreconditions(document, input.objectIds);
  if (input.style.bondDisplay !== undefined) {
    throw new Error("Bond display is stored on bonds and can encode stereochemistry; style_objects can change only object style. Use edit_structure for a chemical edit.");
  }
  const patches: DocumentPatch[] = [...new Set(input.objectIds)].map(objectId => {
    const { object } = findObject(context, document, objectId);
    const { ringStyles, bondDisplay: _bondDisplay, ...requested } = input.style;
    const style: Record<string, unknown> = { ...object.style, ...requested };
    if (object.type === "molecule") {
      if (requested.color !== undefined) { style.bondColor = requested.color; style.atomLabelColor = requested.color; }
      if (requested.strokeWidth !== undefined) style.bondStrokeWidthPx = requested.strokeWidth;
      if (requested.fontSizePx !== undefined) style.atomLabelFontSizePx = requested.fontSizePx;
    }
    if (ringStyles !== undefined) {
      if (object.type !== "molecule") throw new Error(`Ring styles require a molecule: ${objectId}.`);
      const validRings = new Set(nativeMoleculeRings(object).map(ring => ring.ringKey));
      const invalid = ringStyles.find(ring => !validRings.has(ring.ringKey));
      if (invalid) throw new Error(`Ring ${invalid.ringKey} does not exist in ${objectId}.`);
      const previous = object.style.ringStyles;
      style.ringStyles = { ...(previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {}),
        ...Object.fromEntries(ringStyles.map(({ ringKey, ...ringStyle }) => [ringKey, ringStyle])) };
    }
    DocumentObjectSchema.parse({ ...object, style });
    return { op: "updateObject", objectId, changes: { style } };
  });
  return { patch: { op: "batch", patches }, summary: `Restyled ${patches.length} objects`, warnings: [], checkPreconditions };
}
export function buildMoveObjects(context: AssistantToolContext, input: ToolInput<"move_objects">): AssistantWrite {
  const document = requireDocument(context);
  const checkPreconditions = captureWritePreconditions(document, input.objectIds, "move",
    "relativeTo" in input.to ? [input.to.relativeTo] : []);
  const entries = [...new Set(input.objectIds)].map(id => findObject(context, document, id));
  if (entries.some(entry => entry.page.id !== entries[0]!.page.id)) throw new Error("Move objects must be on one page.");
  for (const { object } of entries) {
    // Moving an independently anchored mark can alter the molecule's charge during reconciliation.
    if (object.type === "electron-mark" || object.type === "group" || object.type === "reaction") {
      throw new Error(`Cannot safely move ${object.type} ${object.id} independently; its linked geometry must be moved with the canvas tools.`);
    }
    if (object.type === "mechanism-arrow" && (object.source.kind !== "point" || object.target.kind !== "point")) {
      throw new Error(`Cannot move atom-anchored mechanism arrow ${object.id} independently.`);
    }
    if (object.type === "graphic" && object.data.pathD && !object.data.pathNodes && !object.data.lineStart && !object.data.arcCenter && !object.data.freehandPoints) {
      throw new Error(`Cannot safely move legacy path ${object.id} without editable path geometry.`);
    }
  }
  const originals = entries.map(entry => entry.object);
  const to = input.to;
  if ("relativeTo" in to && input.objectIds.includes(to.relativeTo)) throw new Error("A move cannot be relative to an object being moved.");
  const anchor = "relativeTo" in to ? findObject(context, document, to.relativeTo) : undefined;
  if (anchor && anchor.page.id !== entries[0]!.page.id) throw new Error("The relative object must be on the same page.");
  const relative = anchor && "side" in to ? { anchor: anchor.object, side: to.side } : undefined;
  const cells = arrangementCells(originals);
  const placed = "arrange" in input.to
    ? arrangeCells(context, cells, entries[0]!.page.id, input.to.arrange === "row" ? cells.length : Math.ceil(Math.sqrt(cells.length)), input.objectIds)
    : placement(context, originals, entries[0]!.page.id, relative, input.objectIds);
  // The moved objects were resolved on their page above; never look them up again by bare id.
  const originalById = new Map(originals.map(object => [object.id, object]));
  const patches: DocumentPatch[] = placed.objects.map(object => {
    const original = originalById.get(object.id)!;
    const changes: Partial<DocumentObject> = {};
    for (const key of Object.keys(object) as (keyof DocumentObject)[]) {
      if (JSON.stringify(object[key]) !== JSON.stringify(original[key])) Object.assign(changes, { [key]: object[key] });
    }
    return { op: "updateObject", objectId: object.id, changes };
  });
  return { patch: { op: "batch", patches }, summary: `Moved ${patches.length} objects`, warnings: [], checkPreconditions };
}

/** Refuse rather than leave mechanism annotations or attachment points referencing removed geometry. */
export function refuseAnchoredObjects(document: ChemDraftDocument, objectId: string, action: string): void {
  for (const page of document.pages) for (const candidate of page.objects) {
    if (objectAnchors(candidate).some(anchor => anchor.kind !== "point" && anchor.objectId === objectId)) {
      const linked = candidate.type === "electron-mark" ? `electron marks (${candidate.id})` : `${candidate.type} ${candidate.id}`;
      throw new Error(`Cannot safely ${action} ${objectId} without its anchored ${linked}; use the canvas tools to edit the linked mechanism.`);
    }
  }
}
