import {
  applyPatches, createImageGraphicObject, nextObjectId, type ChemDraftDocument, type DocumentPatch, type GraphicObject
} from "@chemdraft/chem-core";
import { firstPage, phase4Timestamp } from "@chemdraft/document-workflow-core";
import { sameFrame, STACK_TOLERANCE, visiblePaintOrder, type StackFrame } from "./dropStacking";
import type { PreparedDroppedImage } from "./prepareDroppedImage";

/** Each further picture of one drop moves down and right by this much, in page units. */
export const DROP_CASCADE_OFFSET = 24;
/**
 * The share of the page, in each direction, that a dropped picture may fill. A larger picture is
 * shrunk to fit this centred box, so the margin around it keeps its selection handles on the canvas
 * (owner rule, 2026-11-27): a page-sized picture once landed edge to edge with its handles hidden.
 */
export const DROP_FIT_PAGE_FRACTION = 0.8;

export interface PagePointLike { x: number; y: number }
export interface DropFrame { x: number; y: number; width: number; height: number; scaled: boolean }

/** Where along one axis a picture may lie: `start` to `start + length`. */
interface AxisRoom { start: number; length: number }

/** Where along one axis a picture's top-left coordinate may lie: `lo` to `hi`. */
interface CornerRange { lo: number; hi: number }

/** The corner range of a picture `extent` long in `room`; `hi` is never below `lo`. */
const cornerRange = (room: AxisRoom, extent: number): CornerRange =>
  ({ lo: room.start, hi: Math.max(room.start, room.start + room.length - extent) });

/**
 * Whether a picture can move along this axis at all. A picture that fills its room may differ from
 * it by rounding alone; it counts as fixed, so it never shortens the step of the pictures beside it.
 */
const movable = (range: CornerRange) => range.hi - range.lo > STACK_TOLERANCE;

const clampTo = (value: number, range: CornerRange) => Math.min(Math.max(value, range.lo), range.hi);

/**
 * Top-left coordinates along one axis for a cascade of `extents`, each within its own `ranges` entry.
 * The first picture is centred on `point` whenever it fits there, and otherwise moved only as far as
 * it must to lie in its range. Picture `i` starts `i` steps from that corner: down/right by
 * preference, up/left when there is more room there, with the step shortened to fit. Stepping
 * corners rather than centres leaves every earlier picture a strip along its top and left edges (or
 * bottom and right, going up/left) that no later picture covers, whatever their sizes, wherever the
 * rooms let every step be taken in full (`arrangeDroppedImages` handles the rest). A picture
 * that fills its room on this axis sits at its range's start without limiting the step for others.
 */
function cascadeCorners(point: number, extents: readonly number[], ranges: readonly CornerRange[], cascade: number): number[] {
  if (!extents.length) return [];
  const place = (value: number, index: number) => movable(ranges[index]!) ? clampTo(value, ranges[index]!) : ranges[index]!.lo;
  const anchor = clampTo(point - extents[0]! / 2, ranges[0]!);
  let forward = cascade;
  let backward = cascade;
  for (let index = 1; index < ranges.length; index++) {
    const range = ranges[index]!;
    if (!movable(range)) continue;
    forward = Math.min(forward, Math.max(0, range.hi - anchor) / index);
    backward = Math.min(backward, Math.max(0, anchor - range.lo) / index);
  }
  if (forward >= backward) return ranges.map((_, index) => place(anchor + index * forward, index));
  if (ranges.every((range, index) => !movable(range) || anchor - index * backward <= range.hi)) {
    return ranges.map((_, index) => place(anchor - index * backward, index));
  }
  // A larger picture can start beyond its range even at the full reverse step. Pull each anchor into
  // its own range before stepping so equally large pictures still get distinct corners.
  const anchors = ranges.map(range => clampTo(anchor, range));
  for (let index = 1; index < anchors.length; index++) {
    const range = ranges[index]!;
    if (movable(range)) backward = Math.min(backward, Math.max(0, anchors[index]! - range.lo) / index);
  }
  return anchors.map((start, index) => place(start - index * backward, index));
}

interface Placement { frames: DropFrame[]; xRanges: CornerRange[]; yRanges: CornerRange[] }

function placeWithRanges(
  page: { width: number; height: number },
  point: PagePointLike,
  sizes: readonly { width: number; height: number }[],
  cascade: number
): Placement {
  const box = { width: page.width * DROP_FIT_PAGE_FRACTION, height: page.height * DROP_FIT_PAGE_FRACTION };
  const fitted = sizes.map(size => {
    const fit = Math.min(1, box.width / size.width, box.height / size.height);
    return { width: size.width * fit, height: size.height * fit, scaled: fit < 1 };
  });
  const room = (pageLength: number, boxLength: number, scaled: boolean): AxisRoom =>
    scaled ? { start: (pageLength - boxLength) / 2, length: boxLength } : { start: 0, length: pageLength };
  const xRanges = fitted.map(size => cornerRange(room(page.width, box.width, size.scaled), size.width));
  const yRanges = fitted.map(size => cornerRange(room(page.height, box.height, size.scaled), size.height));
  const xs = cascadeCorners(point.x, fitted.map(size => size.width), xRanges, cascade);
  const ys = cascadeCorners(point.y, fitted.map(size => size.height), yRanges, cascade);
  const frames = fitted.map(({ width, height, scaled }, index) => ({ x: xs[index]!, y: ys[index]!, width, height, scaled }));
  return { frames, xRanges, yRanges };
}

/**
 * Frames for the pictures of one drop. The first is centred on `point` where it fits, the rest
 * cascade from its top-left corner (see `cascadeCorners`). Each keeps its natural size unless it is
 * larger than `DROP_FIT_PAGE_FRACTION` of the page in either direction; then it shrinks uniformly
 * (never grows) to fit that share of the page and lies within the centred box of that size, leaving
 * a margin on every side. Every picture lies wholly on the page.
 */
export function placeDroppedImages(
  page: { width: number; height: number },
  point: PagePointLike,
  sizes: readonly { width: number; height: number }[],
  cascade = DROP_CASCADE_OFFSET
): DropFrame[] {
  return placeWithRanges(page, point, sizes, cascade).frames;
}

export interface DropArrangement {
  /** In drop order. */
  frames: DropFrame[];
  /** Indices into `frames`, bottom to top. */
  paintOrder: number[];
  /**
   * Pictures left with exactly the same frame, because no place in their room gives them an edge of
   * their own (pictures that fill the margin box): each group as indices into `frames`, in drop order.
   */
  stacked: number[][];
}

/**
 * How many places a coincident picture tries before it stays stacked: a bound on a drop's work. A
 * drop holds at most `MAX_DROPPED_IMAGES` (50) pictures, so at most 49 of them are coincident and
 * the search makes at most 49 * 256 paint-order checks (`visiblePaintOrder`), whatever the page holds.
 */
export const SEPARATION_TRIES = 256;

/** Counts the work of one arrangement, for tests: `trials` is the paint-order checks the search made. */
export interface ArrangementWork { trials: number }

/** Directions a coincident picture steps in, in order: down and right first, as the cascade does. */
const SEPARATION_DIRECTIONS = [[1, 1], [1, 0], [0, 1], [-1, -1], [-1, 0], [0, -1], [1, -1], [-1, 1]] as const;

/**
 * Places where `frame` could go instead, each within its own corner ranges, in the order they are
 * tried. First a step of the cascade's size in every direction, then of a half, a quarter and an
 * eighth of it, so the edge it shows is as wide as its room allows; then, nearest first among
 * themselves, every other place that can change what
 * shows: the ends of its ranges, each position where an edge of `frame` meets an edge of another
 * frame, and the middle of each stretch between two such positions.
 */
function separationCandidates(
  frame: StackFrame, others: readonly StackFrame[], xRange: CornerRange, yRange: CornerRange, cascade: number
) {
  const steps = [1, 1 / 2, 1 / 4, 1 / 8].flatMap(fraction => SEPARATION_DIRECTIONS.map(([dx, dy]) => ({
    x: clampTo(frame.x + dx * fraction * cascade, xRange), y: clampTo(frame.y + dy * fraction * cascade, yRange)
  })));
  const axis = (size: number, range: CornerRange, starts: readonly number[], sizes: readonly number[]) => {
    const edges = [...new Set([range.lo, range.hi, ...starts.flatMap((other, index) => {
      const end = other + sizes[index]!;
      return [other, end, other - size, end - size];
    })].map(value => clampTo(value, range)))].sort((a, b) => a - b);
    return [...edges, ...edges.slice(1).map((edge, index) => (edge + edges[index]!) / 2)];
  };
  const xs = axis(frame.width, xRange, others.map(other => other.x), others.map(other => other.width));
  const ys = axis(frame.height, yRange, others.map(other => other.y), others.map(other => other.height));
  const distance = ({ x, y }: { x: number; y: number }) => Math.hypot(x - frame.x, y - frame.y);
  const places = xs.flatMap(x => ys.map(y => ({ x, y }))).sort((a, b) => distance(a) - distance(b));
  const seen = new Set<string>();
  return [...steps, ...places].filter(({ x, y }) => {
    const key = `${x},${y}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return Math.abs(x - frame.x) > STACK_TOLERANCE || Math.abs(y - frame.y) > STACK_TOLERANCE;
  });
}

/**
 * Moves each picture whose frame is the same as an earlier picture's to the first place in its room
 * where every picture still keeps visible area (the first of them stays where it was put). Places are
 * tried in the order `separationCandidates` gives, at most `SEPARATION_TRIES` of them: whole cascade
 * steps first, then smaller steps, then the other places nearest first. The first place that leaves
 * every picture visible is taken, so a copy moves a full step when one works, not the least distance
 * that passes the tolerance. A picture no place frees, such as a second copy of one that fills the
 * margin box, stays stacked.
 */
function separateCoincidentFrames(
  placement: Placement, arrangement: Omit<DropArrangement, "stacked">, cascade: number, work?: ArrangementWork
): DropArrangement {
  const frames = [...arrangement.frames];
  let paintOrder = arrangement.paintOrder;
  for (let index = 1; index < frames.length; index++) {
    const frame = frames[index]!;
    if (!frames.slice(0, index).some(other => sameFrame(other, frame))) continue;
    const others = frames.filter((_, other) => other !== index);
    const candidates = separationCandidates(frame, others, placement.xRanges[index]!, placement.yRanges[index]!, cascade);
    for (const { x, y } of candidates.slice(0, SEPARATION_TRIES)) {
      const moved = { ...frame, x, y };
      if (others.some(other => sameFrame(other, moved))) continue;
      const trial = frames.map((other, at) => at === index ? moved : other);
      if (work) work.trials++;
      const order = visiblePaintOrder(trial);
      if (!order) continue;
      frames[index] = moved;
      paintOrder = order;
      break;
    }
  }
  const stacked: number[][] = [];
  const grouped = new Set<number>();
  for (let index = 0; index < frames.length; index++) {
    if (grouped.has(index)) continue;
    const group = frames.flatMap((other, at) => at >= index && sameFrame(other, frames[index]!) ? [at] : []);
    if (group.length < 2) continue;
    for (const at of group) grouped.add(at);
    stacked.push(group);
  }
  return { frames, paintOrder, stacked };
}

/**
 * Frames and a paint order for one drop in which every picture keeps some area no picture above it
 * covers, so a click can reach it. Pictures with the same frame are the exception (`dropStacking.ts`):
 * the later one moves to the nearest place in its room that gives it an edge of its own, keeping the
 * rest of this guarantee, and only where none exists (pictures that fill the margin box) do they stay
 * stacked, listed in `stacked`. Otherwise the cascade of `placeDroppedImages` is kept whenever some
 * paint order of it works, and painted in drop order whenever that does. Mixed sizes can defeat every
 * order of the cascade: pictures that between them tile a larger one, each covered by the larger one.
 * Every picture then takes the same top-left corner, the first picture's moved only as far as every
 * picture needs to stay in its room (the margin box's corner lies in every room, since every picture
 * fits the box). Frames that share a corner and are painted largest first always work: a frame above
 * covers the far corner of one below only if it is at least as wide and as tall, which a frame no
 * larger in area is only when the two are the same.
 */
export function arrangeDroppedImages(
  page: { width: number; height: number },
  point: PagePointLike,
  sizes: readonly { width: number; height: number }[],
  cascade = DROP_CASCADE_OFFSET,
  work?: ArrangementWork
): DropArrangement {
  const placement = placeWithRanges(page, point, sizes, cascade);
  const { frames } = placement;
  if (!frames.length) return { frames: [], paintOrder: [], stacked: [] };
  const paintOrder = visiblePaintOrder(frames);
  if (paintOrder) return separateCoincidentFrames(placement, { frames, paintOrder }, cascade, work);
  const common = (value: number, ranges: readonly CornerRange[]) => {
    const lo = Math.max(...ranges.map(range => range.lo));
    const hi = Math.max(lo, Math.min(...ranges.map(range => range.hi)));
    return Math.min(Math.max(value, lo), hi);
  };
  const x = common(frames[0]!.x, placement.xRanges);
  const y = common(frames[0]!.y, placement.yRanges);
  const shared = frames.map(frame => ({ ...frame, x, y }));
  const largestFirst = shared.map((_, index) => index)
    .sort((a, b) => shared[b]!.width * shared[b]!.height - shared[a]!.width * shared[a]!.height || a - b);
  return separateCoincidentFrames(placement, { frames: shared, paintOrder: visiblePaintOrder(shared) ?? largestFirst }, cascade, work);
}

export interface InsertDroppedImagesResult {
  document: ChemDraftDocument;
  objectIds: string[];
  /** Names of pictures shrunk to fit the page (with its margin, `DROP_FIT_PAGE_FRACTION`). */
  scaledToPage: string[];
}

/**
 * Add every picture of one drop and select them, in a single patch batch: the caller commits it as
 * one undo entry. Object ids are allocated against the document being committed. Pictures are
 * painted in the order `arrangeDroppedImages` gives and selected in drop order.
 */
export function insertDroppedImages(
  document: ChemDraftDocument,
  images: readonly PreparedDroppedImage[],
  point: PagePointLike
): InsertDroppedImagesResult {
  const page = firstPage(document);
  const reserved = new Set<string>();
  const objects: GraphicObject[] = images.map(image => {
    const id = nextObjectId(document, "image", reserved);
    reserved.add(id);
    const object = createImageGraphicObject({ mimeType: image.mimeType, dataBase64: image.dataBase64, center: { x: 0, y: 0 }, id });
    return image.naturalSize ? { ...object, width: image.naturalSize.width, height: image.naturalSize.height } : object;
  });
  const { frames, paintOrder } = arrangeDroppedImages(page, point, objects);
  const placed = objects.map((object, index) => {
    const { x, y, width, height } = frames[index]!;
    return { ...object, x, y, width, height };
  });
  const patches: DocumentPatch[] = [
    ...paintOrder.map(index => ({ op: "addObject" as const, pageId: page.id, object: placed[index]! })),
    { op: "setSelection", pageId: page.id, objectIds: placed.map(object => object.id) }
  ];
  return {
    document: placed.length ? applyPatches(document, patches, { now: phase4Timestamp }) : document,
    objectIds: placed.map(object => object.id),
    scaledToPage: images.filter((_, index) => frames[index]!.scaled).map(image => image.name)
  };
}
