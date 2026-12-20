import { applyPatch, createCustomPageLayout, cssPxToPageSize, pageMarginFromLayout, pageLayoutSourceUnit, type ChemDraftDocument } from "@chemdraft/chem-core";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import type { RequestPageSpaceProvider } from "@chemdraft/plugin-host";
import { moleculeVisualBoundsForArrangement, objectFrameBoundsForPageFit, tableVisualBoundsForArrangement,
  textVisualBoundsForPageFit, unionLayoutBounds, type LayoutBounds } from "@chemdraft/layout-engine";
import { nativePrompt } from "./nativePrompt";
import { PAGE_ENLARGEMENT_MESSAGE } from "./dialogs/dialogProtocol";
import { copyAsPagePaddingPx, documentObjectVisualBounds, expectedPageTranslation, translateDocumentPage } from "./documentWorkflow";

export type PageEnlargementDecision = "enlarge" | "keep" | "unanswered";

/** One decision per action (or assistant request), including concurrent/batched writes.
 * An abandoned question stays unanswered for the action; a late native answer cannot authorize it.
 */
export class PageEnlargementConsent {
  private decision?: Promise<PageEnlargementDecision>;
  private readonly promptAbort = new AbortController();
  constructor(private readonly platform?: ShortcutPlatform) {}
  async confirm(signal?: AbortSignal): Promise<PageEnlargementDecision> {
    if (signal?.aborted) {
      this.promptAbort.abort();
      this.decision ??= Promise.resolve("unanswered");
      return "unanswered";
    }
    const decision = this.decision ??= nativePrompt({ title: "ChemDraft", owner: "document", kind: "info",
      message: PAGE_ENLARGEMENT_MESSAGE,
      choices: [{ id: "enlarge", label: "Enlarge" }, { id: "keep", label: "Keep Page Size", cancel: true }]
    }, async () => "keep", this.promptAbort.signal, undefined, this.platform)
      .then(choice => this.promptAbort.signal.aborted ? "unanswered" : choice === "enlarge" ? "enlarge" : "keep");
    if (!signal) return decision;
    let stop!: () => void;
    try {
      return await Promise.race([decision, new Promise<PageEnlargementDecision>(resolve => {
        stop = () => {
          this.promptAbort.abort();
          resolve("unanswered");
        };
        signal.addEventListener("abort", stop, { once: true });
        if (signal.aborted) stop();
      })]);
    } finally { signal.removeEventListener("abort", stop); }
  }
}

export interface PageFitPlan {
  keep: ChemDraftDocument;
  growth: { pageId: string; width: number; height: number; shiftX?: number; shiftY?: number; objectIds?: string[] }[];
}

const visualBounds = (object: ChemDraftDocument["pages"][number]["objects"][number],
  objects: ChemDraftDocument["pages"][number]["objects"]) =>
  object.type === "table" ? tableVisualBoundsForArrangement(object)
    : object.type === "text" ? textVisualBoundsForPageFit(object)
    : object.type === "graphic" || object.type === "mechanism-arrow" ? documentObjectVisualBounds(object, objects)
      : object.type === "molecule" ? moleculeVisualBoundsForArrangement(object) : objectFrameBoundsForPageFit(object);

/**
 * The document an SVG, PDF or raster export of whole pages draws: each page whose content reaches past it grows to hold
 * that content with the export frame's margin (`copyAsPagePaddingPx`, the Content crop's), so an export never crops a
 * drawing. A page's content can outgrow it without any edit to the page: a CDXML file saves its page around the
 * drawing, and choosing another style for the document draws the same structures larger (#655 b round 23). The page
 * grows only on the sides the content reaches past, and the content moves only when it reaches past the left or top
 * edge. Measured as a page fit measures it (`visualBounds`: drawn labels, text lines, art ink). A document whose
 * content fits every page is returned as it is, so it exports at exactly its page size. Only the exported copy
 * changes: the document, its page and its undo history do not.
 */
export function exportPageGrownToContent(document: ChemDraftDocument): ChemDraftDocument {
  let grown = document;
  for (const page of document.pages) {
    const content = unionLayoutBounds(page.objects.filter(object => object.type !== "group" && object.type !== "reaction")
      .map(object => visualBounds(object, page.objects)));
    if (!content || (content.x >= -1e-6 && content.y >= -1e-6 && content.x + content.width <= page.width + 1e-6
      && content.y + content.height <= page.height + 1e-6)) continue;
    const outside = { left: content.x < -1e-6, top: content.y < -1e-6,
      right: content.x + content.width > page.width + 1e-6, bottom: content.y + content.height > page.height + 1e-6 };
    const left = outside.left ? content.x - copyAsPagePaddingPx : 0;
    const top = outside.top ? content.y - copyAsPagePaddingPx : 0;
    const right = outside.right ? content.x + content.width + copyAsPagePaddingPx : page.width;
    const bottom = outside.bottom ? content.y + content.height + copyAsPagePaddingPx : page.height;
    const width = right - left, height = bottom - top;
    const unit = pageLayoutSourceUnit(page.layout);
    const resized = applyPatch(grown, { op: "updatePageLayout", pageId: page.id,
      layout: createCustomPageLayout(cssPxToPageSize(width, unit), cssPxToPageSize(height, unit), unit, page.margin) });
    grown = translateDocumentPage(resized, page.id, -left, -top);
  }
  return grown;
}

/** Inspect only added or geometrically changed objects. Existing off-page content and explicit
 * Page Setup changes must not turn a selection, deletion or colour edit into a question.
 * Builders may propose a larger layout; strip that growth until consent, retaining their exact
 * placement for Keep Page Size. Once triggered, measure the whole affected page so a uniform
 * left/top translation also fits pre-existing content at the opposite edge.
 */
export function planDocumentPageFit(before: ChemDraftDocument, proposed: ChemDraftDocument,
  requiredBoundsByPage?: Map<string, LayoutBounds>): PageFitPlan {
  const growth: PageFitPlan["growth"] = [];
  let keep = proposed;
  for (const page of proposed.pages) {
    const previous = before.pages.find(candidate => candidate.id === page.id);
    if (!previous || page.objects === previous.objects) continue;
    const old = new Map(previous.objects.map(object => [object.id, object]));
    const changed = page.objects.filter(object => {
      if (object.type === "group" || object.type === "reaction") return false;
      const original = old.get(object.id);
      return !original || ((original !== object || object.type === "mechanism-arrow") &&
        JSON.stringify(visualBounds(original, previous.objects)) !== JSON.stringify(visualBounds(object, page.objects)));
    });
    if (!changed.length) continue;
    const rects = changed.map(object => visualBounds(object, page.objects));
    const outside = (rect: (typeof rects)[number]) => rect.x < -1e-6 || rect.y < -1e-6 ||
      rect.x + rect.width > previous.width + 1e-6 || rect.y + rect.height > previous.height + 1e-6;
    const overflow = rects.filter(outside);
    const grew = page.width > previous.width || page.height > previous.height;
    if (!overflow.length && !grew) continue;
    const allRects = page.objects.filter(object => object.type !== "group" && object.type !== "reaction")
      .map(object => visualBounds(object, page.objects));
    const left = Math.max(0, ...allRects.map(rect => -rect.x));
    const top = Math.max(0, ...allRects.map(rect => -rect.y));
    const shiftX = left > 1e-6 ? left : 0;
    const shiftY = top > 1e-6 ? top : 0;
    // A translation must fit all content it moves. With no shift, retain the existing
    // right/bottom-only growth policy (unrelated pre-existing overflow stays unchanged).
    const fitRects = shiftX || shiftY ? allRects : rects;
    const width = Math.max(previous.width, page.width, ...fitRects.map(rect => rect.x + rect.width)) + shiftX;
    const height = Math.max(previous.height, page.height, ...fitRects.map(rect => rect.y + rect.height)) + shiftY;
    requiredBoundsByPage?.set(page.id, unionLayoutBounds(overflow.length ? overflow : rects)!);
    growth.push({ pageId: page.id, width: Math.ceil(width * 0.75) / 0.75, height: Math.ceil(height * 0.75) / 0.75,
      shiftX, shiftY,
      objectIds: changed.filter((_, index) => outside(rects[index]!)).map(object => object.id) });
    if (page.width !== previous.width || page.height !== previous.height) {
      keep = { ...keep, pages: keep.pages.map(candidate => candidate.id === page.id
        ? { ...candidate, width: previous.width, height: previous.height, layout: previous.layout, margin: previous.margin }
        : candidate) };
    }
  }
  return { keep, growth };
}

/** Page layout and content are returned together, for ONE existing history commit. */
export function applyPageFitDecision(plan: PageFitPlan, enlarge: boolean): ChemDraftDocument {
  const growth = enlarge ? plan.growth : [];
  return growth.reduce((document, growth) => {
    const page = document.pages.find(page => page.id === growth.pageId)!;
    const unit = pageLayoutSourceUnit(page.layout);
    const resized = applyPatch(document, { op: "updatePageLayout", pageId: page.id,
      layout: createCustomPageLayout(cssPxToPageSize(growth.width, unit), cssPxToPageSize(growth.height, unit), unit, page.margin) });
    return translateDocumentPage(resized, page.id, growth.shiftX ?? 0, growth.shiftY ?? 0);
  }, plan.keep);
}

/** Compute the authorized result directly from the baseline, independent of the page mover. */
function projectPageFit(baseline: ChemDraftDocument, plan: PageFitPlan): ChemDraftDocument {
  const pages = baseline.pages.map(page => {
    const growth = plan.growth.find(item => item.pageId === page.id);
    if (!growth) return page;
    const unit = pageLayoutSourceUnit(page.layout);
    const layout = createCustomPageLayout(cssPxToPageSize(growth.width, unit), cssPxToPageSize(growth.height, unit), unit, page.margin);
    return { ...page, layout, width: layout.widthPx, height: layout.heightPx, margin: pageMarginFromLayout(layout),
      objects: page.objects.map(object => expectedPageTranslation(object, growth.shiftX ?? 0, growth.shiftY ?? 0)) };
  });
  return { ...baseline, pages };
}

export const planRequestPageFit: RequestPageSpaceProvider["plan"] = (before, proposed, minimum) => {
  const requiredBounds = new Map<string, LayoutBounds>();
  const plan = planDocumentPageFit(before, proposed, requiredBounds);
  if (minimum) {
    const growth = plan.growth.find(item => item.pageId === minimum.pageId);
    if (growth) {
      growth.width = Math.max(growth.width, minimum.width);
      growth.height = Math.max(growth.height, minimum.height);
    } else {
      const page = before.pages.find(page => page.id === minimum.pageId);
      if (page && (minimum.width > page.width || minimum.height > page.height)) {
        plan.growth.push({ ...minimum, width: Math.max(page.width, minimum.width), height: Math.max(page.height, minimum.height) });
        requiredBounds.set(page.id, { x: 0, y: 0, width: minimum.width, height: minimum.height });
      }
    }
  }
  return {
    growth: plan.growth.map(({ pageId, width, height, shiftX = 0, shiftY = 0 }) => ({
      pageId, requiredBounds: requiredBounds.get(pageId)!, width, height, shiftX, shiftY,
      movedObjectIds: shiftX || shiftY ? proposed.pages.find(page => page.id === pageId)!.objects.map(object => object.id).sort() : []
    })),
    apply: () => applyPageFitDecision(plan, true),
    project: baseline => projectPageFit(baseline, plan)
  };
};

/** Fitting commits stay synchronous. The caller owns history and rechecks its captured tab/document
 * after the native box: a late answer must never overwrite a gesture, edit, undo or replaced tab.
 * The commit callback also receives the applied host transform for checking writes against a baseline.
 */
export function commitWithPageFit(before: ChemDraftDocument, proposed: ChemDraftDocument,
  commit: (document: ChemDraftDocument, fitBaseline: (baseline: ChemDraftDocument) => ChemDraftDocument) => void,
  options: { consent?: PageEnlargementConsent; signal?: AbortSignal; isCurrent?: () => boolean;
    onCommit?: (document: ChemDraftDocument, outcome: { decision: "fits" | "enlarge" | "keep"; plan: PageFitPlan }) => void } = {}
): Promise<void> | undefined {
  options.signal?.throwIfAborted();
  const plan = planDocumentPageFit(before, proposed);
  if (!plan.growth.length) { commit(proposed, baseline => baseline); options.onCommit?.(proposed, { decision: "fits", plan }); return undefined; }
  return (options.consent ?? new PageEnlargementConsent()).confirm(options.signal).then(decision => {
    options.signal?.throwIfAborted();
    if (decision === "unanswered") throw new Error("No answer to the enlarge-page question; nothing was inserted.");
    if (options.isCurrent && !options.isCurrent()) throw new Error("The drawing changed while the page question was open; try the action again.");
    const document = applyPageFitDecision(plan, decision === "enlarge");
    commit(document, baseline => decision === "enlarge" ? projectPageFit(baseline, plan) : baseline);
    options.onCommit?.(document, { decision, plan });
  });
}
