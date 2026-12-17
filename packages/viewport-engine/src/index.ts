export interface Point {
  x: number;
  y: number;
}

export interface RulerUnitState {
  kind: "inch" | "centimeter" | "pixel";
  label: string;
  pixelsPerUnit: number;
  subdivisions: number;
}

export interface ViewportState {
  scale: number;
  translateX: number;
  translateY: number;
  scrollOriginX: number;
  scrollOriginY: number;
  pageOriginX: number;
  pageOriginY: number;
  rulerUnit: RulerUnitState;
  minZoom: number;
  maxZoom: number;
}

export interface ViewportOptions {
  scale?: number;
  translateX?: number;
  translateY?: number;
  scrollOriginX?: number;
  scrollOriginY?: number;
  pageOriginX?: number;
  pageOriginY?: number;
  rulerUnit?: RulerUnitState;
  minZoom?: number;
  maxZoom?: number;
}

export interface RulerRenderState {
  scrollPos: number;
  zoom: number;
  unit: number;
  segment: number;
  range: [number, number];
}

export type RulerTickKind = "major" | "mid" | "minor";
export type CrosshairTickKind = "half" | "quarter" | "minor";

export interface RulerTick {
  value: number;
  position: number;
  label: string;
  kind: RulerTickKind;
}

export interface CrosshairTick {
  index: number;
  position: number;
  kind: CrosshairTickKind;
}

export interface RulerTickOptions {
  visibleLengthPx: number;
  scrollOffsetPx: number;
  pageLengthPx: number;
  rulerUnit?: RulerUnitState;
  scale?: number;
}

export const inchRulerUnit: RulerUnitState = {
  kind: "inch",
  label: "in",
  pixelsPerUnit: 96,
  subdivisions: 8
};

export const centimeterRulerUnit: RulerUnitState = {
  kind: "centimeter",
  label: "cm",
  pixelsPerUnit: 96 / 2.54,
  subdivisions: 10
};

export function createViewportState(options: ViewportOptions = {}): ViewportState {
  const minZoom = options.minZoom ?? 0.25;
  const maxZoom = options.maxZoom ?? 8.5;

  return {
    scale: clamp(options.scale ?? 1, minZoom, maxZoom),
    translateX: options.translateX ?? 0,
    translateY: options.translateY ?? 0,
    scrollOriginX: options.scrollOriginX ?? 0,
    scrollOriginY: options.scrollOriginY ?? 0,
    pageOriginX: options.pageOriginX ?? 0,
    pageOriginY: options.pageOriginY ?? 0,
    rulerUnit: options.rulerUnit ?? inchRulerUnit,
    minZoom,
    maxZoom
  };
}

export function screenToPage(point: Point, viewport: ViewportState): Point {
  return {
    x: (point.x - viewport.pageOriginX - viewport.translateX + viewport.scrollOriginX) / viewport.scale,
    y: (point.y - viewport.pageOriginY - viewport.translateY + viewport.scrollOriginY) / viewport.scale
  };
}

export interface ViewportRect extends Point {
  width: number;
  height: number;
}

/** Convert a native desktop frame into page space. All native coordinates must use ONE
 * desktop unit (physical pixels on Windows, desktop points on macOS). Never divide each
 * Windows window's global position by its own DPI. The document scale converts the delta
 * to CSS pixels; the viewport then accounts for page offset, zoom, pan and scroll. */
export function nativeScreenRectToPage(rect: ViewportRect, options: {
  documentOrigin: Point;
  webviewOffset: Point;
  screenUnitsPerCssPixel: number;
  viewport: ViewportState;
}): ViewportRect | undefined {
  const { documentOrigin, webviewOffset, screenUnitsPerCssPixel, viewport } = options;
  if (![rect.x, rect.y, rect.width, rect.height, documentOrigin.x, documentOrigin.y,
    webviewOffset.x, webviewOffset.y, screenUnitsPerCssPixel, viewport.scale,
    viewport.pageOriginX, viewport.pageOriginY, viewport.translateX, viewport.translateY,
    viewport.scrollOriginX, viewport.scrollOriginY].every(Number.isFinite) ||
    rect.width <= 0 || rect.height <= 0 || screenUnitsPerCssPixel <= 0 || viewport.scale <= 0) return undefined;
  const point = screenToPage({
    x: (rect.x - documentOrigin.x - webviewOffset.x) / screenUnitsPerCssPixel,
    y: (rect.y - documentOrigin.y - webviewOffset.y) / screenUnitsPerCssPixel
  }, viewport);
  return { ...point, width: rect.width / screenUnitsPerCssPixel / viewport.scale,
    height: rect.height / screenUnitsPerCssPixel / viewport.scale };
}

export function pageToScreen(point: Point, viewport: ViewportState): Point {
  return {
    x: point.x * viewport.scale + viewport.pageOriginX + viewport.translateX - viewport.scrollOriginX,
    y: point.y * viewport.scale + viewport.pageOriginY + viewport.translateY - viewport.scrollOriginY
  };
}

export function setViewportScale(viewport: ViewportState, scale: number): ViewportState {
  return {
    ...viewport,
    scale: clamp(scale, viewport.minZoom, viewport.maxZoom)
  };
}

export function zoomViewportAtPoint(viewport: ViewportState, nextScale: number, focalScreenPoint: Point): ViewportState {
  const scale = clamp(nextScale, viewport.minZoom, viewport.maxZoom);
  const focalPagePoint = screenToPage(focalScreenPoint, viewport);

  return {
    ...viewport,
    scale,
    translateX: focalScreenPoint.x - viewport.pageOriginX + viewport.scrollOriginX - focalPagePoint.x * scale,
    translateY: focalScreenPoint.y - viewport.pageOriginY + viewport.scrollOriginY - focalPagePoint.y * scale
  };
}

export function zoomViewportBy(viewport: ViewportState, scaleDelta: number, focalScreenPoint: Point): ViewportState {
  return zoomViewportAtPoint(viewport, viewport.scale * scaleDelta, focalScreenPoint);
}

/** One axis of the layout fix-up after a zoom, in client pixels. */
export interface ZoomAnchorAxis {
  /** Where the anchored page point sits now: new scale laid out, current scroll and translate. */
  focal: number;
  /** Where it has to sit (the pointer for wheel/pinch, the visible centre for buttons). */
  target: number;
  /**
   * The current scroll offset on this axis, measured from the page stage's origin (the desktop app
   * moves the stage away from the scroll origin while a negative translate would otherwise carry
   * the page out of scroll reach; see `.page-stage` in App.css). May be negative after the user
   * scrolls into that shift.
   */
  scroll: number;
  /** The largest scroll the page stage allows by itself, without any translate. */
  maxScroll: number;
  /** The page translate (ViewportState.translateX/Y) currently laid out. */
  translate: number;
}

/**
 * Scroll and page translate that move the anchored page point from `focal` to `target`.
 *
 * Scrolling moves the page by -scroll and the translate by +translate, so any pair with the same
 * (translate - scroll) puts the point in the same place. Scroll is preferred; the translate takes
 * only what the scroll range cannot. That is what holds the anchor while the page is narrower or
 * shorter than the window: the page stage centres a narrow page and clamps scroll at 0, so a
 * scroll-only fix-up was silently cut short and the point drifted toward the window centre.
 * Once the page outgrows the window, the translate goes back to 0 at the next zoom wherever the
 * scroll range can carry the whole shift.
 */
export function resolveZoomAnchorAxis(axis: ZoomAnchorAxis): { scroll: number; translate: number } {
  // The scroll that would hold the anchor with no translate at all.
  const wanted = axis.scroll - axis.translate + (axis.focal - axis.target);
  const scroll = clamp(wanted, 0, Math.max(0, axis.maxScroll));
  const translate = scroll - wanted;
  // Drop float dust so an exact fit leaves the viewport state unchanged.
  return { scroll, translate: Math.abs(translate) < 1e-6 ? 0 : translate };
}

export interface ZoomAnchorInput {
  focal: Point;
  target: Point;
  scroll: Point;
  maxScroll: Point;
  translate: Point;
}

/** Both axes of `resolveZoomAnchorAxis`. */
export function resolveZoomAnchor(input: ZoomAnchorInput): { scroll: Point; translate: Point } {
  const pick = (key: "x" | "y") => resolveZoomAnchorAxis({
    focal: input.focal[key], target: input.target[key], scroll: input.scroll[key],
    maxScroll: input.maxScroll[key], translate: input.translate[key]
  });
  const x = pick("x"), y = pick("y");
  return { scroll: { x: x.scroll, y: y.scroll }, translate: { x: x.translate, y: y.translate } };
}

/**
 * The viewport with its page translate back at 0: the page's resting place (centred horizontally
 * while it fits the window). The translate only holds a pointer zoom's anchor for the moment; it is
 * not a view setting, so the session file stores and restores this, never an off-centre page.
 * Returns the same object when the translate is already 0.
 */
export function restingViewport<V extends { translateX: number; translateY: number }>(viewport: V): V {
  return viewport.translateX === 0 && viewport.translateY === 0 ? viewport : { ...viewport, translateX: 0, translateY: 0 };
}

/**
 * The scroll on one axis once its page translate is taken off, in scroll coordinates of the resting
 * layout. The translate moves the page by +translate and the page stage sits `offset` from the
 * scroll origin (App.css gives the stage that reach shift only while a negative translate needs it),
 * so `scroll - offset - translate` keeps the page where it was on screen. That is then clamped to
 * the resting layout's scroll range, `[0, maxScroll]`, where the page sits as the resting layout puts
 * it. A translate of 0 leaves the scroll as it is.
 */
export function restingScrollAxis(scroll: number, translate: number, offset = 0, maxScroll = Number.POSITIVE_INFINITY): number {
  return translate === 0 ? scroll : clamp(scroll - offset - translate, 0, Math.max(0, maxScroll));
}

/** What restingView needs from the layout the view was captured in; see restingScrollAxis. */
export interface RestingViewLayout {
  /** The page stage's offset from the scroll origin (its reach shift); 0 when left out. */
  offset?: Point;
  /** The scroll range with the translate at 0 (stage size less the client size); unbounded when left out. */
  maxScroll?: Point;
}

/**
 * A saved or resized view with its page translate back at 0 and its scroll moved to match
 * (restingScrollAxis on each axis), so the page sits where the resting layout puts it rather than
 * where the old scroll would carry a page that has lost its translate. Zeroing the translate alone
 * once put a page that was in full view entirely above the canvas. Returns the same object when the
 * translate is already 0.
 */
export function restingView<V extends { translateX: number; translateY: number }, T extends { viewport: V; scrollLeft: number; scrollTop: number }>(
  view: T,
  layout: RestingViewLayout = {}
): T {
  const { translateX, translateY } = view.viewport;
  if (translateX === 0 && translateY === 0) return view;
  return {
    ...view,
    viewport: restingViewport(view.viewport),
    scrollLeft: restingScrollAxis(view.scrollLeft, translateX, layout.offset?.x, layout.maxScroll?.x),
    scrollTop: restingScrollAxis(view.scrollTop, translateY, layout.offset?.y, layout.maxScroll?.y)
  };
}

export function wheelDeltaToZoomFactor(deltaY: number, sensitivity = 0.002): number {
  return Math.exp(-deltaY * sensitivity);
}

export function createRulerRenderState(
  viewport: ViewportState,
  pageLengthPx: number,
  scrollOffsetPx: number
): RulerRenderState {
  const zoom = viewport.rulerUnit.pixelsPerUnit * viewport.scale;
  const pageLengthInUnits = pageLengthPx / viewport.rulerUnit.pixelsPerUnit;

  return {
    scrollPos: scrollOffsetPx / viewport.rulerUnit.pixelsPerUnit,
    zoom,
    unit: 1,
    segment: viewport.rulerUnit.subdivisions,
    range: [0, pageLengthInUnits]
  };
}

export function buildRulerTicks(options: RulerTickOptions): RulerTick[] {
  const rulerUnit = options.rulerUnit ?? inchRulerUnit;
  const scale = options.scale ?? 1;
  const unitPx = rulerUnit.pixelsPerUnit * scale;
  const subdivisionPx = unitPx / rulerUnit.subdivisions;
  const pageLengthPx = Math.max(0, options.pageLengthPx * scale);
  const visibleLengthPx = Math.max(0, options.visibleLengthPx);
  const scrollOffsetPx = options.scrollOffsetPx * scale;
  const firstTick = Math.floor(scrollOffsetPx / subdivisionPx) - 1;
  const lastTick = Math.ceil((scrollOffsetPx + visibleLengthPx) / subdivisionPx) + 1;
  const ticks: RulerTick[] = [];

  for (let index = firstTick; index <= lastTick; index += 1) {
    const pagePosition = index * subdivisionPx;
    if (pagePosition < 0 || pagePosition > pageLengthPx) {
      continue;
    }

    const subdivisionIndex = positiveModulo(index, rulerUnit.subdivisions);
    const value = index / rulerUnit.subdivisions;
    ticks.push({
      value,
      position: pagePosition - scrollOffsetPx,
      label: subdivisionIndex === 0 ? formatRulerLabel(value, rulerUnit) : "",
      kind: rulerTickKind(subdivisionIndex, rulerUnit.subdivisions)
    });
  }

  return ticks;
}

export function buildCrosshairTicks(pageLengthPx: number, rulerUnit: RulerUnitState = inchRulerUnit): CrosshairTick[] {
  const subdivisionPx = rulerUnit.pixelsPerUnit / rulerUnit.subdivisions;
  const halfSubdivision = rulerUnit.subdivisions / 2;
  const quarterSubdivision = rulerUnit.subdivisions / 4;
  const tickCount = Math.floor(Math.max(0, pageLengthPx) / subdivisionPx);
  const ticks: CrosshairTick[] = [];

  for (let index = 0; index <= tickCount; index += 1) {
    const position = index * subdivisionPx;
    const subdivisionIndex = positiveModulo(index, rulerUnit.subdivisions);

    ticks.push({
      index,
      position,
      kind: crosshairTickKind(subdivisionIndex, halfSubdivision, quarterSubdivision)
    });
  }

  return ticks;
}

export function viewportCssVars(viewport: ViewportState): Record<string, string | number> {
  return {
    "--page-scale": viewport.scale,
    "--page-translate-x": `${viewport.translateX}px`,
    "--page-translate-y": `${viewport.translateY}px`,
    "--ruler-unit-px": `${viewport.rulerUnit.pixelsPerUnit * viewport.scale}px`,
    "--ruler-minor-px": `${(viewport.rulerUnit.pixelsPerUnit / viewport.rulerUnit.subdivisions) * viewport.scale}px`
  };
}

function crosshairTickKind(
  subdivisionIndex: number,
  halfSubdivision: number,
  quarterSubdivision: number
): CrosshairTickKind {
  if (subdivisionIndex === 0 || subdivisionIndex === halfSubdivision) {
    return "half";
  }

  if (subdivisionIndex === quarterSubdivision || subdivisionIndex === halfSubdivision + quarterSubdivision) {
    return "quarter";
  }

  return "minor";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rulerTickKind(subdivisionIndex: number, subdivisions: number): RulerTickKind {
  if (subdivisionIndex === 0) {
    return "major";
  }

  if (subdivisionIndex === subdivisions / 2) {
    return "mid";
  }

  return "minor";
}

function formatRulerLabel(value: number, rulerUnit: RulerUnitState): string {
  if (rulerUnit.kind === "pixel") {
    return String(Math.round(value));
  }

  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}
