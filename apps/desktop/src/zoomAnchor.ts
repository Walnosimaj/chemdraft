import { useEffect, type Dispatch, type SetStateAction } from "react";
import { resolveZoomAnchor, restingScrollAxis, type Point, type RestingViewLayout } from "@chemdraft/viewport-engine";
import { documentZoomCenterScroll, documentZoomVisibleRect, type DocumentZoomClientRect } from "./documentZoom";

/** What the zoom fix-up reads from the scrolling canvas (`.canvas-region`). */
export interface DocumentZoomScrollBox {
  scrollLeft: number;
  scrollTop: number;
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
}

/**
 * Wheel/pinch: keep the point under the pointer (scroll, then the translate). Buttons, menu, keys:
 * bring it to the visible centre by scrolling only, with the translate back at 0.
 */
export type DocumentZoomAnchorTarget = { point: Point } | { visible: DocumentZoomClientRect };

/**
 * What the fix-up reads from `.page-stage`: its own size bounds the scroll (not the canvas's scroll
 * size, which a positive translate inflates), and its offset is the reach shift App.css gives it
 * while a negative translate would otherwise carry the page past the scroll origin.
 */
export interface DocumentZoomStage {
  offsetWidth: number;
  offsetHeight: number;
  offsetLeft?: number;
  offsetTop?: number;
}

/**
 * The scroll offsets and page translate to apply once a zoom's new scale is laid out, so the
 * anchored page point lands on its target. `page` is the page's client rect as laid out now,
 * `focal` the client point the anchored page point sits at now, and `stage` the `.page-stage`
 * element (the canvas's scroll size bounds the scroll when there is no stage). See
 * resolveZoomAnchorAxis for why a translate is needed at all.
 *
 * Only a pointer zoom (wheel, pinch) uses the translate: the point under the pointer has to stay
 * there even where scrolling cannot carry it. A zoom about the visible centre (buttons, menu, typed
 * values, keys) scrolls only, as it always did, and sets the translate back to 0, so the page
 * returns to its resting place (centred while it fits) after any earlier pointer zoom.
 *
 * The scroll returned is measured from the stage's own origin, not the canvas's: the stage moves by
 * its reach shift (App.css, `.page-stage`), which depends on the translate, so the canvas scroll is
 * only known once the new translate is laid out. applyDocumentZoomAnchorLayout does that.
 */
export function documentZoomAnchorLayout(
  canvas: DocumentZoomScrollBox,
  stage: DocumentZoomStage | null | undefined,
  page: DocumentZoomClientRect,
  focal: Point,
  target: DocumentZoomAnchorTarget,
  translate: { translateX: number; translateY: number }
): { scrollLeft: number; scrollTop: number; translateX: number; translateY: number } {
  const { offset, maxScroll } = documentZoomStageLayout(canvas, stage);
  const scroll = { x: canvas.scrollLeft - offset.x, y: canvas.scrollTop - offset.y };
  if ("visible" in target) {
    // Where the page and the anchored point sit with the translate taken off at the same scroll:
    // the translate moves the page by +translate, independent of the scroll. Copy each field: `page`
    // is a DOMRect in the app, whose fields are prototype getters that an object spread drops, which
    // made width/height undefined, the scroll NaN, and the browser then scrolled to 0,0.
    const resting = {
      left: page.left - translate.translateX, top: page.top - translate.translateY, width: page.width, height: page.height
    };
    const shift = documentZoomCenterScroll(resting,
      { x: focal.x - translate.translateX, y: focal.y - translate.translateY }, target.visible);
    // Scroll only: the browser would clamp to the same range.
    return {
      scrollLeft: Math.min(Math.max(scroll.x + shift.x, 0), Math.max(0, maxScroll.x)),
      scrollTop: Math.min(Math.max(scroll.y + shift.y, 0), Math.max(0, maxScroll.y)),
      translateX: 0,
      translateY: 0
    };
  }
  const next = resolveZoomAnchor({
    focal, target: target.point, scroll, maxScroll, translate: { x: translate.translateX, y: translate.translateY }
  });
  return { scrollLeft: next.scroll.x, scrollTop: next.scroll.y, translateX: next.translate.x, translateY: next.translate.y };
}

/** The page point a pointer zoom (wheel, pinch) kept under the pointer, for the next notch. */
export interface DocumentZoomPointerAnchor {
  focalPagePoint: Point;
  clientPoint: Point;
  documentIdentity: number;
}

/**
 * How far, in client px on either axis, the page point measured under the pointer may sit from the
 * one the previous notch anchored there and still count as the same point: more than a scroll
 * snapped to whole device pixels can move it (under 1 px), less than any deliberate scroll.
 */
export const DOCUMENT_ZOOM_POINTER_ANCHOR_TOLERANCE_PX = 1.5;

/**
 * The page point a pointer zoom keeps under `clientPoint`. `measured` is the point under it in the
 * page as laid out now, at `scale`. WebView2 snaps the scroll a zoom sets to whole pixels, always
 * the same way, so the laid-out page sits up to a pixel off where the previous notch put it;
 * re-measuring every notch made each notch start from the last one's error, and the errors added
 * up (zoom-wheel-residual-creep). So a notch at the same pointer, in the same document, whose
 * measured point is within the snapping tolerance of the previous anchor keeps that anchor's page
 * point. Anything else (the pointer moved, the user scrolled, another document) uses `measured`.
 */
export function documentZoomPointerFocalPoint(
  measured: Point,
  clientPoint: Point,
  documentIdentity: number,
  scale: number,
  previous: DocumentZoomPointerAnchor | undefined
): Point {
  if (!previous || previous.documentIdentity !== documentIdentity ||
      previous.clientPoint.x !== clientPoint.x || previous.clientPoint.y !== clientPoint.y) {
    return measured;
  }
  const dx = Math.abs(measured.x - previous.focalPagePoint.x) * scale;
  const dy = Math.abs(measured.y - previous.focalPagePoint.y) * scale;
  return dx <= DOCUMENT_ZOOM_POINTER_ANCHOR_TOLERANCE_PX && dy <= DOCUMENT_ZOOM_POINTER_ANCHOR_TOLERANCE_PX
    ? previous.focalPagePoint
    : measured;
}

/**
 * The stage's reach shift (its offset from the scroll origin) and the scroll range it allows by
 * itself, without any translate: the layout restingView needs to put a saved view's page at its
 * resting place. The stage's size does not depend on the translate, only its offset does.
 */
export function documentZoomStageLayout(
  canvas: DocumentZoomScrollBox,
  stage: DocumentZoomStage | null | undefined
): Required<RestingViewLayout> {
  return {
    offset: { x: stage?.offsetLeft ?? 0, y: stage?.offsetTop ?? 0 },
    maxScroll: {
      x: scrollRange(stage?.offsetWidth || canvas.scrollWidth, canvas.clientWidth),
      y: scrollRange(stage?.offsetHeight || canvas.scrollHeight, canvas.clientHeight)
    }
  };
}

/**
 * The translate with each axis on which the page fits the visible area set back to 0, so the page
 * returns to its resting place there (centred horizontally). Used when the window is resized: a
 * pointer zoom that ended with the page fitting keeps its translate (the anchor must hold), but it
 * should not outlive the next change of window size. Axes where the page does not fit keep theirs.
 */
export function documentZoomFitTranslate(
  page: { width: number; height: number },
  visible: { width: number; height: number },
  translate: { translateX: number; translateY: number }
): { translateX: number; translateY: number } {
  return {
    translateX: page.width <= visible.width ? 0 : translate.translateX,
    translateY: page.height <= visible.height ? 0 : translate.translateY
  };
}

/**
 * The layout to apply on a window resize (applyDocumentZoomAnchorLayout), or undefined when no axis
 * changes: the translate from documentZoomFitTranslate, and on each axis it sets back to 0 the
 * scroll moved with it (restingScrollAxis), so the page lands at its resting place instead of where
 * the old scroll carries it without its translate (it jumped above the canvas). Axes whose page
 * does not fit keep their translate and their scroll. Scroll is measured from the stage's origin,
 * as documentZoomAnchorLayout returns it.
 */
export function documentZoomFitLayout(
  canvas: DocumentZoomScrollBox,
  stage: DocumentZoomStage | null | undefined,
  page: { width: number; height: number },
  visible: { width: number; height: number },
  translate: { translateX: number; translateY: number }
): { scrollLeft: number; scrollTop: number; translateX: number; translateY: number } | undefined {
  const next = documentZoomFitTranslate(page, visible, translate);
  if (next.translateX === translate.translateX && next.translateY === translate.translateY) return undefined;
  const { offset, maxScroll } = documentZoomStageLayout(canvas, stage);
  const axis = (scroll: number, from: number, to: number, shift: number, max: number) =>
    to === from ? scroll - shift : restingScrollAxis(scroll, from, shift, max);
  return {
    scrollLeft: axis(canvas.scrollLeft, translate.translateX, next.translateX, offset.x, maxScroll.x),
    scrollTop: axis(canvas.scrollTop, translate.translateY, next.translateY, offset.y, maxScroll.y),
    ...next
  };
}

/**
 * On a window resize, set the page translate back to 0 on each axis where the page now fits the
 * visible area, with that axis's scroll (documentZoomFitLayout). Window resizes only, not canvas
 * resizes: a scrollbar the reach shift adds or removes after a pointer zoom resizes the canvas and
 * must not undo the anchor.
 */
export function useDocumentZoomFitReset<V extends { translateX: number; translateY: number }>(
  canvasRef: { readonly current: HTMLElement | null },
  pageRef: { readonly current: HTMLElement | null },
  rulerInset: number,
  viewportRef: { current: V },
  setViewport: Dispatch<SetStateAction<V>>
): void {
  useEffect(() => {
    const reset = () => {
      const canvas = canvasRef.current, page = pageRef.current, current = viewportRef.current;
      if (!canvas || !page || (current.translateX === 0 && current.translateY === 0)) return;
      const stage = page.closest<HTMLElement>(".page-stage");
      const visible = documentZoomVisibleRect(canvas.getBoundingClientRect(), canvas, rulerInset);
      const next = documentZoomFitLayout(canvas, stage, page.getBoundingClientRect(), visible, current);
      if (!next) return;
      applyDocumentZoomAnchorLayout(canvas, stage, next);
      setViewport((latest) => {
        viewportRef.current = { ...latest, translateX: next.translateX, translateY: next.translateY };
        return viewportRef.current;
      });
    };
    window.addEventListener("resize", reset);
    return () => window.removeEventListener("resize", reset);
  }, [canvasRef, pageRef, rulerInset, viewportRef, setViewport]);
}

/**
 * Lay out documentZoomAnchorLayout's result: the new translate goes on the stage first (React sets
 * the same values when it renders the viewport), so the stage takes its new reach shift and the
 * scroll range grows before the scroll is set. The browser would otherwise clamp a scroll past the
 * old range and the anchor would slip.
 */
export function applyDocumentZoomAnchorLayout(
  canvas: { scrollLeft: number; scrollTop: number },
  stage: (DocumentZoomStage & { style: { setProperty(name: string, value: string): void } }) | null | undefined,
  next: { scrollLeft: number; scrollTop: number; translateX: number; translateY: number }
): void {
  stage?.style.setProperty("--page-translate-x", `${next.translateX}px`);
  stage?.style.setProperty("--page-translate-y", `${next.translateY}px`);
  canvas.scrollLeft = next.scrollLeft + (stage?.offsetLeft ?? 0);
  canvas.scrollTop = next.scrollTop + (stage?.offsetTop ?? 0);
}

/** No laid-out size at all (no layout engine, as in jsdom): leave the scroll unbounded, as it always was. */
function scrollRange(extent: number, client: number): number {
  return extent > 0 ? extent - client : Number.POSITIVE_INFINITY;
}
