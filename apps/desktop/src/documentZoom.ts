import type { ViewportState } from "@chemdraft/viewport-engine";
import type { CommandSpec } from "./commands";

export const DOCUMENT_ZOOM_PRESETS = [25, 50, 75, 100, 200, 400] as const;
export const DOCUMENT_ZOOM_STEPS = [25, 50, 75, 100, 125, 150, 200, 300, 400, 600, 850] as const;

/** Buttons/shortcuts move to the next stop; smooth wheel values snap in the chosen direction. */
export function documentZoomStepScale(viewport: DocumentZoomState, direction: 1 | -1): number {
  const stops = [viewport.minZoom, ...DOCUMENT_ZOOM_STEPS.map(percent => percent / 100)
    .filter(scale => scale > viewport.minZoom && scale < viewport.maxZoom), viewport.maxZoom];
  return direction === 1
    ? stops.find(scale => scale > viewport.scale + 1e-9) ?? viewport.maxZoom
    : stops.reverse().find(scale => scale < viewport.scale - 1e-9) ?? viewport.minZoom;
}
export function documentZoomCommandId(percent: typeof DOCUMENT_ZOOM_PRESETS[number]): string {
  return `view.zoomPercent.${percent}`;
}
export function documentZoomScaleForCommand(commandId: string): number | undefined {
  const percent = DOCUMENT_ZOOM_PRESETS.find(value => documentZoomCommandId(value) === commandId);
  return percent === undefined ? undefined : percent / 100;
}
/** View ▸ Actual Size: the toolbar's own 100% preset command, so both share one action. */
export const ACTUAL_SIZE_COMMAND_ID = documentZoomCommandId(100);
/** The View menu's zoom commands, in menu order: Zoom In, Zoom Out, Actual Size. */
export const ZOOM_MENU_COMMAND_IDS: readonly string[] = ["view.zoomIn", "view.zoomOut", ACTUAL_SIZE_COMMAND_ID];
export const documentZoomActions: CommandSpec[] = DOCUMENT_ZOOM_PRESETS.map(percent => ({
  id: documentZoomCommandId(percent), title: `Zoom to ${percent}%`, icon: "zoomIn", source: "core", category: "view"
}));

/** Old sessions stored a 50% floor. All document tabs must support the new presets. */
export function normalizeDocumentZoomRange(viewport: ViewportState): ViewportState {
  return { ...viewport, minZoom: Math.min(viewport.minZoom, 0.25), maxZoom: Math.max(viewport.maxZoom, 4) };
}
export type DocumentZoomState = Pick<ViewportState, "scale" | "minZoom" | "maxZoom">;

export interface DocumentZoomClientRect { left: number; top: number; width: number; height: number }
type CanvasClientBox = { clientLeft: number; clientTop: number; clientWidth: number; clientHeight: number };

/** The visible drawing area in client coordinates, excluding borders, scrollbars and visible rulers. */
export function documentZoomVisibleRect(
  rect: { left: number; top: number },
  canvas: CanvasClientBox,
  rulerInset: number
): DocumentZoomClientRect {
  const insetX = Math.min(rulerInset, canvas.clientWidth);
  const insetY = Math.min(rulerInset, canvas.clientHeight);
  return {
    left: rect.left + canvas.clientLeft + insetX,
    top: rect.top + canvas.clientTop + insetY,
    width: canvas.clientWidth - insetX,
    height: canvas.clientHeight - insetY
  };
}

/** Center of the visible drawing area, excluding borders, scrollbars and visible rulers. */
export function documentZoomClientCenter(
  rect: { left: number; top: number },
  canvas: CanvasClientBox,
  rulerInset: number
) {
  const visible = documentZoomVisibleRect(rect, canvas, rulerInset);
  return { x: visible.left + visible.width / 2, y: visible.top + visible.height / 2 };
}

/**
 * The client point a zoom about the visible centre keeps (toolbar buttons, the zoom menu and its
 * typed values, View ▸ Zoom, the zoom keys): the visible centre, except on an axis where that
 * centre is off the page. There it is the middle of the page's visible part, or of the page if none
 * of it is visible on that axis. Otherwise the zoom anchored a pasteboard point: from 25%, whose
 * page sits at the top of a taller view, typing 400% anchored a point below the page, and the
 * keep-in-view rule then parked the page's bottom edge at the centre.
 */
export function documentZoomCenterAnchor(
  visible: DocumentZoomClientRect,
  page?: DocumentZoomClientRect
): { x: number; y: number } {
  const axis = (viewStart: number, viewSize: number, pageStart: number, pageSize: number) => {
    const center = viewStart + viewSize / 2;
    if (center >= pageStart && center <= pageStart + pageSize) return center;
    const low = Math.max(viewStart, pageStart), high = Math.min(viewStart + viewSize, pageStart + pageSize);
    return low <= high ? (low + high) / 2 : pageStart + pageSize / 2;
  };
  if (!page) return { x: visible.left + visible.width / 2, y: visible.top + visible.height / 2 };
  return {
    x: axis(visible.left, visible.width, page.left, page.width),
    y: axis(visible.top, visible.height, page.top, page.height)
  };
}

/**
 * How far to scroll the canvas after a zoom about the visible centre (toolbar buttons, the zoom
 * menu, View ▸ Zoom and the zoom keys), once the new scale is laid out. `page` is the page's client
 * rect at the new scale before this scroll, `focal` the client point the anchored page point now
 * sits at, `visible` the drawing area (`documentZoomVisibleRect`). Adding the result to
 * scrollLeft/scrollTop puts the anchor back at the visible centre, as the buttons always did, but
 * never leaves the page out of view: per axis, a page that fits the visible area keeps its centre
 * inside it, and a larger page keeps covering the visible centre. Without this, an anchor on the
 * pasteboard beside a small page (a typed 25% or 400% from a scrolled view) carried the view off
 * the page, which stayed out of sight until the user scrolled.
 */
export function documentZoomCenterScroll(
  page: DocumentZoomClientRect,
  focal: { x: number; y: number },
  visible: DocumentZoomClientRect
): { x: number; y: number } {
  const axis = (pageStart: number, pageSize: number, focalAt: number, viewStart: number, viewSize: number) => {
    const center = viewStart + viewSize / 2;
    // Scrolling by `delta` moves the page's start to pageStart - delta.
    const [min, max] = pageSize <= viewSize
      ? [pageStart + pageSize / 2 - (viewStart + viewSize), pageStart + pageSize / 2 - viewStart]
      : [pageStart - center, pageStart + pageSize - center];
    return Math.min(max, Math.max(min, focalAt - center));
  };
  return {
    x: axis(page.left, page.width, focal.x, visible.left, visible.width),
    y: axis(page.top, page.height, focal.y, visible.top, visible.height)
  };
}

export function isDocumentZoomState(value: unknown): value is DocumentZoomState {
  if (!value || typeof value !== "object") return false;
  const state = value as DocumentZoomState;
  return [state.scale, state.minZoom, state.maxZoom].every(value => typeof value === "number" && Number.isFinite(value)) &&
    state.minZoom > 0 && state.maxZoom >= state.minZoom && state.scale >= state.minZoom && state.scale <= state.maxZoom;
}
