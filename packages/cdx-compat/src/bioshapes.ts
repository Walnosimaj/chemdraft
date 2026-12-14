import type { Point } from "@chemdraft/chem-core";
import { PROPS } from "./cdxTags";
import { cdxmlToCssPx, formatNumber } from "./coordinates";
import { elementView, type OrderedXmlNode } from "./cdxmlXml";
import { ChemDraftObjectTagPrefix } from "./cdxmlText";
import { BIOSHAPE_MAX_OUTLINE_NODES, bioshapeOutline, dnaDrawingParameters, isDrawnBioshapeType, runsAlongWidth, translateBioshapeNodes, type BioshapePathNode, type DrawnBioshapeType } from "./bioshapeGeometry";

/**
 * CDX/CDXML `<bioshape>` objects (object tag 0x8025): biological drawings such as an antibody, a
 * receptor or a ribosome. ChemDraft draws eleven common types with its own outlines
 * (`bioshapeGeometry.ts`, `DRAWN_BIOSHAPE_TYPES`) as native closed paths; every other type is a
 * placeholder box. Either way the source attributes are kept and written back on every CDXML and CDX
 * export, so a figure that passes through ChemDraft keeps them. The reader that opens the written
 * file draws its own art for the type.
 *
 * Coordinates: the attributes stay in CDXML points as the source file wrote them. The frame
 * (`bioshapeFrame`) is in ChemDraft's page space (CSS px), as every imported object's frame is.
 */

const bioshapeTypeProperty = PROPS.find(([tag]) => tag === 0x0AC0)!;

/** The type names the CDX/CDXML format defines for BioShapeType, in its own spelling, numbered as in binary CDX. */
const bioshapeTypeCodes: ReadonlyMap<string, number> = new Map((bioshapeTypeProperty[3] ?? "").split(",").map(entry => {
  const separator = entry.indexOf("=");
  return [entry.slice(separator + 1), Number(entry.slice(0, separator))] as const;
}));

/** Readable names for the warning text. Our own wording. */
const bioshapeTypeLabels: Readonly<Record<string, string>> = {
  "1SubstrateEnzyme": "one-substrate enzyme",
  "2SubstrateEnzyme": "two-substrate enzyme",
  Receptor: "receptor",
  GProteinAlpha: "G protein alpha subunit",
  GProteinBeta: "G protein beta subunit",
  GProteinGamma: "G protein gamma subunit",
  Immunoglobin: "immunoglobulin",
  IonChannel: "ion channel",
  EndoplasmicReticulum: "endoplasmic reticulum",
  Golgi: "Golgi",
  MembraneLine: "membrane line",
  MembraneArc: "membrane arc",
  MembraneEllipse: "membrane ellipse",
  MembraneMicelle: "micelle",
  DNA: "DNA",
  HelixProtein: "helix protein",
  Mitochondrion: "mitochondrion",
  Cloud: "cloud",
  tRNA: "tRNA",
  RibosomeA: "ribosome A",
  RibosomeB: "ribosome B"
};

/** Every bioshape type the format defines (Undefined excepted), with its readable label. */
export const BIOSHAPE_TYPES: readonly { name: string; code: number; label: string }[] = [...bioshapeTypeCodes]
  .filter(([name]) => name !== "Undefined")
  .map(([name, code]) => ({ name, code, label: bioshapeTypeLabels[name] ?? name }));

/** The per-type shape parameters (tags 0x0AC1-0x0ACF): written back verbatim. */
export const BIOSHAPE_PARAMETER_ATTRIBUTES: readonly string[] = PROPS
  .filter(([tag]) => tag >= 0x0AC1 && tag <= 0x0ACF).map(([, name]) => name);

/** Position attributes a move shifts: "x y" pairs (BoundingBox is two of them) and "x y z" triples. */
export const BIOSHAPE_POSITION_PAIRS: readonly string[] = ["BoundingBox", "p"];
export const BIOSHAPE_POSITION_TRIPLES: readonly string[] = ["Center3D", "MajorAxisEnd3D", "MinorAxisEnd3D", "Head3D", "Tail3D"];

export interface BioshapeType {
  /** The attribute's text, trimmed; undefined when the bioshape names no type. */
  name?: string;
  /** The format's spelling when the name is one it defines (matched without regard to case). */
  knownName?: string;
  /** "Golgi", `unknown bioshape type "Cylinder"`, or "no bioshape type". */
  description: string;
}

export function bioshapeType(value: string | undefined): BioshapeType {
  const name = value?.trim();
  if (!name || name === "Undefined" || name === "0") return { ...(name ? { name } : {}), description: "no bioshape type" };
  const known = BIOSHAPE_TYPES.find(type => type.name === name || type.name.toLowerCase() === name.toLowerCase()
    || /^\d+$/.test(name) && type.code === Number(name));
  return known
    ? { name, knownName: known.name, description: known.label }
    : { name, description: `unknown bioshape type ${JSON.stringify(name)}` };
}

/** Whether binary CDX can store the type: a defined name, or a number that fits its 16-bit field. */
export function bioshapeTypeFitsCdx(value: string | undefined): boolean {
  if (value === undefined) return true;
  const text = value.trim();
  if (/^-?\d+$/.test(text)) return Number(text) >= -32768 && Number(text) <= 65535;
  return [...bioshapeTypeCodes.keys()].some(name => name.toLowerCase() === text.toLowerCase());
}

export interface Bioshape {
  type: BioshapeType;
  /** Present per-type parameters (EnzymeReceptorSize, NeckWidth, ...), verbatim. */
  parameters: Readonly<Record<string, string>>;
  color?: string;
  bgcolor?: string;
  fadePercent?: number;
  lineWidth?: number;
  fillType?: string;
  rotationAngle?: number;
  /** In CDXML points, as written; each is undefined when absent or malformed. */
  boundingBox?: { left: number; top: number; right: number; bottom: number };
  p?: Point;
  center?: Point;
  majorAxisEnd?: Point;
  minorAxisEnd?: Point;
  head?: Point;
  tail?: Point;
  /** Which attributes place it: "box" (BoundingBox), "axes" (Center3D and MajorAxisEnd3D), "ends" (Head3D and Tail3D), "point" (p), or "none". */
  placement: "box" | "axes" | "ends" | "point" | "none";
}

function finiteNumbers(value: string | undefined, min: number, max: number): number[] | undefined {
  const numbers = value?.trim().split(/\s+/).map(Number);
  return numbers && numbers.length >= min && numbers.length <= max && numbers.every(Number.isFinite) ? numbers : undefined;
}

function point2(value: string | undefined): Point | undefined {
  const numbers = finiteNumbers(value, 2, 2);
  return numbers ? { x: numbers[0], y: numbers[1] } : undefined;
}

function point3(value: string | undefined): Point | undefined {
  const numbers = finiteNumbers(value, 2, 3);
  return numbers ? { x: numbers[0], y: numbers[1] } : undefined;
}

function optionalNumber(value: string | undefined): number | undefined {
  const number = value === undefined || value.trim() === "" ? NaN : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/** Read a bioshape's attributes. Nothing here is required: a malformed or absent value reads as undefined. */
export function readBioshape(attributes: Readonly<Record<string, string>>): Bioshape {
  const box = finiteNumbers(attributes.BoundingBox, 4, 4);
  const parameters: Record<string, string> = {};
  for (const name of BIOSHAPE_PARAMETER_ATTRIBUTES) if (attributes[name] !== undefined) parameters[name] = attributes[name];
  const shape: Bioshape = {
    type: bioshapeType(attributes.BioShapeType),
    parameters,
    ...(attributes.color !== undefined ? { color: attributes.color } : {}),
    ...(attributes.bgcolor !== undefined ? { bgcolor: attributes.bgcolor } : {}),
    ...(optionalNumber(attributes.FadePercent) !== undefined ? { fadePercent: optionalNumber(attributes.FadePercent) } : {}),
    ...(optionalNumber(attributes.LineWidth) !== undefined ? { lineWidth: optionalNumber(attributes.LineWidth) } : {}),
    ...(attributes.FillType !== undefined ? { fillType: attributes.FillType } : {}),
    ...(optionalNumber(attributes.RotationAngle) !== undefined ? { rotationAngle: optionalNumber(attributes.RotationAngle) } : {}),
    ...(box ? { boundingBox: { left: box[0], top: box[1], right: box[2], bottom: box[3] } } : {}),
    placement: "none"
  };
  const points: [keyof Bioshape, string | undefined, (value: string | undefined) => Point | undefined][] = [
    ["p", attributes.p, point2], ["center", attributes.Center3D, point3], ["majorAxisEnd", attributes.MajorAxisEnd3D, point3],
    ["minorAxisEnd", attributes.MinorAxisEnd3D, point3], ["head", attributes.Head3D, point3], ["tail", attributes.Tail3D, point3]
  ];
  for (const [key, text, read] of points) {
    const value = read(text);
    if (value) (shape as unknown as Record<string, unknown>)[key] = value;
  }
  shape.placement = shape.boundingBox ? "box" : shape.center && shape.majorAxisEnd ? "axes"
    : shape.head && shape.tail ? "ends" : shape.p ? "point" : "none";
  return shape;
}

/** Page-space frame (CSS px) from points "left top right bottom", at least 1 px each way. */
function frameFromBounds(left: number, top: number, right: number, bottom: number) {
  return {
    x: cdxmlToCssPx(Math.min(left, right)),
    y: cdxmlToCssPx(Math.min(top, bottom)),
    width: Math.max(1, cdxmlToCssPx(Math.abs(right - left))),
    height: Math.max(1, cdxmlToCssPx(Math.abs(bottom - top)))
  };
}

/**
 * Where the placeholder stands, in page space: the BoundingBox when it is usable; else the box the
 * oriented axes span (Center3D, MajorAxisEnd3D and MinorAxisEnd3D, which already carry the rotation;
 * a missing minor axis is taken as as long as the major one, at right angles to it); else the box
 * around Head3D and Tail3D; else a 1x1 frame at p; else the page origin.
 */
export function bioshapeFrame(attributes: Readonly<Record<string, string>>): { x: number; y: number; width: number; height: number } {
  const shape = readBioshape(attributes);
  if (shape.boundingBox) {
    const { left, top, right, bottom } = shape.boundingBox;
    return frameFromBounds(left, top, right, bottom);
  }
  if (shape.center && shape.majorAxisEnd) {
    const c = shape.center;
    const major = { x: shape.majorAxisEnd.x - c.x, y: shape.majorAxisEnd.y - c.y };
    const minor = shape.minorAxisEnd ? { x: shape.minorAxisEnd.x - c.x, y: shape.minorAxisEnd.y - c.y } : { x: -major.y, y: major.x };
    const halfWidth = Math.abs(major.x) + Math.abs(minor.x), halfHeight = Math.abs(major.y) + Math.abs(minor.y);
    return frameFromBounds(c.x - halfWidth, c.y - halfHeight, c.x + halfWidth, c.y + halfHeight);
  }
  if (shape.head && shape.tail) return frameFromBounds(shape.tail.x, shape.tail.y, shape.head.x, shape.head.y);
  if (shape.p) return { x: cdxmlToCssPx(shape.p.x), y: cdxmlToCssPx(shape.p.y), width: 1, height: 1 };
  return { x: 0, y: 0, width: 1, height: 1 };
}

/**
 * The frame the import placed a bioshape at, as recorded in `compatibility.unknown.cdxmlBioshapeFrame`;
 * undefined when there is no usable record. Export measures a move or resize from this frame. A
 * placeholder from embedded ChemDraft data written before bioshapes were written back has none: an
 * older import put it at its BoundingBox, its p or the page origin, which says nothing about where
 * its axis points stand, so it is written back with its points as the file had them.
 */
export function storedBioshapeFrame(value: unknown): { x: number; y: number; width: number; height: number } | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { x, y, width, height } = value as Record<string, unknown>;
  return [x, y, width, height].every(number => typeof number === "number" && Number.isFinite(number))
    ? { x: x as number, y: y as number, width: width as number, height: height as number } : undefined;
}

/**
 * A color as ChemDraft's color setter accepts it, "#rgb" or "#rrggbb" (the "#" optional, any case),
 * as "#rrggbb"; anything else, "none" included, is undefined.
 */
export function normalizeBioshapeColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const hex = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${[...hex].map(digit => digit.repeat(2)).join("")}`;
  return /^[0-9a-f]{6}$/.test(hex) ? `#${hex}` : undefined;
}

/**
 * What a fill or stroke is painted with, read as the renderer reads it: an explicit paint first
 * (`fillPaint`, `strokePaint`), else the color. "none" is no paint; a color ChemDraft's color setter
 * accepts is that color ("#rrggbb"); a gradient or other paint a bioshape cannot store is "other";
 * undefined when neither says anything a bioshape can use (absent, or a color it cannot read).
 */
export type BioshapePaint = { kind: "none" } | { kind: "color"; color: string } | { kind: "other" };

export function bioshapePaint(paint: unknown, color: unknown): BioshapePaint | undefined {
  if (typeof paint === "object" && paint !== null && typeof (paint as Record<string, unknown>).kind === "string") {
    const { kind, color: paintColor } = paint as Record<string, unknown>;
    if (kind === "none") return { kind: "none" };
    if (kind === "solid") {
      if (typeof paintColor === "string" && paintColor.trim().toLowerCase() === "none") return { kind: "none" };
      const solid = normalizeBioshapeColor(paintColor);
      return solid ? { kind: "color", color: solid } : { kind: "other" };
    }
    return { kind: "other" };
  }
  if (typeof color === "string" && color.trim().toLowerCase() === "none") return { kind: "none" };
  const hex = normalizeBioshapeColor(color);
  return hex ? { kind: "color", color: hex } : undefined;
}

/**
 * The import warning: what the placeholder stands for, and that export writes it back. The exceptions
 * (children a bioshape cannot hold, a type binary CDX cannot store) are each reported by export.
 */
export function bioshapeImportWarning(
  sourceFormat: "CDXML" | "CDX",
  id: string | undefined,
  attributes: Readonly<Record<string, string>>,
  overDrawingLimit = false
): string {
  const type = bioshapeType(attributes.BioShapeType);
  const reason = overDrawingLimit ? "the file has too many biological shapes for ChemDraft to draw them all"
    : isDrawnBioshapeType(type.knownName) ? "the file gives it no box or axes to draw it in"
    : type.knownName ? "ChemDraft does not draw this bioshape type yet"
    : type.name === undefined || type.description === "no bioshape type" ? "the file names no bioshape type for it"
      : "ChemDraft does not recognize this bioshape type";
  return `${sourceFormat} bioshape ${id ?? "(no id)"} (${type.description}) is shown as a placeholder box; ${reason}; it is saved back when you export CDXML or CDX.`;
}

/**
 * The source attributes moved by `offset` (CDXML points): BoundingBox and every position point
 * (p, Center3D, MajorAxisEnd3D, MinorAxisEnd3D, Head3D, Tail3D); a 3D point keeps its z. Returns the
 * names of position attributes that could not be moved because their text is malformed.
 */
export function shiftBioshapeAttributes(attributes: Record<string, string>, offset: Point): string[] {
  const unmoved: string[] = [];
  const shift = (name: string, stride: number, exact?: number) => {
    const text = attributes[name];
    if (text === undefined) return;
    const values = text.trim().split(/\s+/).map(Number);
    const wellFormed = values.every(Number.isFinite) && (exact === undefined ? values.length >= 2 && values.length <= stride : values.length === exact);
    if (!wellFormed) { unmoved.push(name); return; }
    for (let index = 0; index + 1 < values.length; index += stride) {
      values[index] += offset.x;
      values[index + 1] += offset.y;
    }
    attributes[name] = values.map(formatNumber).join(" ");
  };
  shift("BoundingBox", 2, 4);
  shift("p", 2, 2);
  for (const name of BIOSHAPE_POSITION_TRIPLES) shift(name, 3);
  return unmoved;
}

/** A node a kept XML tree can hold: an object (an element, text, CDATA or a comment), not null, a number or an array. */
function isXmlNode(node: unknown): node is OrderedXmlNode {
  return typeof node === "object" && node !== null && !Array.isArray(node);
}

/**
 * A copy of a kept element with every malformed node (`isXmlNode`) removed from its children, at every
 * depth; `skipped` counts them.
 */
function withoutMalformedNodes(node: OrderedXmlNode, skipped: { count: number }): OrderedXmlNode {
  const element = elementView(node);
  if (!element || !Array.isArray(node[element.name])) return node;
  const children = (node[element.name] as unknown[]).flatMap(child => {
    if (isXmlNode(child)) return [withoutMalformedNodes(child, skipped)];
    skipped.count += 1;
    return [];
  });
  return { ...node, [element.name]: children };
}

/**
 * The children a written bioshape keeps: its object tags (not ChemDraft's own, which belong to the
 * document envelope). Anything else is reported by name so export can warn about it; whitespace and
 * comments are not content. A malformed node (null, a number, an array: never what the XML reader
 * makes, but a hand-edited or damaged ChemDraft document can hold one), at any depth, is skipped and
 * counted in `malformed`.
 */
export function bioshapeChildrenForExport(children: readonly unknown[]): { kept: OrderedXmlNode[]; dropped: string[]; malformed: number } {
  const kept: OrderedXmlNode[] = [];
  const dropped: string[] = [];
  const skipped = { count: 0 };
  for (const node of children) {
    if (!isXmlNode(node)) { skipped.count += 1; continue; }
    const element = elementView(node);
    if (!element) {
      if (node["#comment"] !== undefined) continue;
      const text = node["#text"] ?? node["#cdata"];
      if (text === undefined || (typeof text === "string" && text.trim() === "")) continue;
      if (Array.isArray(text) && text.every(part => typeof part === "object" && part !== null && typeof (part as OrderedXmlNode)["#text"] === "string"
        && ((part as OrderedXmlNode)["#text"] as string).trim() === "")) continue;
      dropped.push("text");
      continue;
    }
    if (element.name === "objecttag" && element.attributes.Name?.startsWith(ChemDraftObjectTagPrefix) !== true) kept.push(withoutMalformedNodes(node, skipped));
    else dropped.push(`<${element.name}>`);
  }
  return { kept, dropped, malformed: skipped.count };
}

/**
 * Most outline nodes one import draws for all of its bioshapes together: CDXML or binary CDX, every
 * page, group and fragment. A drawn shape is admitted only while a shape of the largest possible
 * outline (`BIOSHAPE_MAX_OUTLINE_NODES`, 520) still fits, so at least 384 of the largest membranes
 * or DNA strands are drawn, and many thousands of the smaller types (an antibody or a cloud has a few
 * dozen nodes). A real figure holds tens of bioshapes, a few thousand nodes in all; only a very large
 * document reaches this. Past it, the remaining bioshapes are kept as placeholder boxes, as an
 * undrawn type is, and written back unchanged, so opening such a document stays quick and its size in
 * memory stays proportional to the file.
 */
export const BIOSHAPE_OUTLINE_NODE_BUDGET = 200_000;

/** What one import has drawn of `BIOSHAPE_OUTLINE_NODE_BUDGET`, and how many bioshapes it kept as placeholders past it. */
export interface BioshapeDrawingBudget {
  nodes: number;
  placeholders: number;
}

/** A fresh budget: one for each import. */
export function bioshapeDrawingBudget(): BioshapeDrawingBudget {
  return { nodes: 0, placeholders: 0 };
}

/**
 * Whether one more bioshape may be drawn: checked before its outline is built, against the largest
 * outline any type can have, so the nodes drawn never pass the budget. Every shape is measured
 * against that same largest outline, so once one is refused every later one is too: the shapes drawn
 * are the first ones the import reaches.
 */
export function bioshapeDrawingFits(budget: BioshapeDrawingBudget): boolean {
  return budget.nodes + BIOSHAPE_MAX_OUTLINE_NODES <= BIOSHAPE_OUTLINE_NODE_BUDGET;
}

/** The one import warning for every bioshape kept as a placeholder box past the drawing limit. */
export function bioshapeDrawingLimitWarning(sourceFormat: "CDXML" | "CDX", placeholders: number): string {
  const many = placeholders !== 1;
  return `This ${sourceFormat} file has too many biological shapes to draw: ${placeholders} bioshape${many ? "s are" : " is"} shown as placeholder box${many ? "es" : ""}. `
    + `${many ? "They are" : "It is"} saved back unchanged when you export CDXML or CDX.`;
}

/** The import note for a drawn bioshape: the outline is ChemDraft's own, and export writes the bioshape back. */
export function bioshapeDrawnWarning(sourceFormat: "CDXML" | "CDX", id: string | undefined, attributes: Readonly<Record<string, string>>): string {
  const type = bioshapeType(attributes.BioShapeType);
  const angle = readBioshape(attributes).rotationAngle;
  const unturned = bioshapePlacement(attributes)?.placedBy === "box" && angle !== undefined && normalizeBioshapeRotation(angle) !== 0
    ? "; its RotationAngle is not applied, since its BoundingBox already gives the area it occupies" : "";
  return `${sourceFormat} bioshape ${id ?? "(no id)"} (${type.description}) is drawn with ChemDraft's own outline for the type, which other programs may draw differently${unturned}; it is saved back as the same bioshape when you export CDXML or CDX.`;
}

export interface BioshapePlacement {
  type: DrawnBioshapeType;
  /** Page space (CSS px), unrotated: the shape is drawn in it and turned by `rotation` about its centre. */
  frame: { x: number; y: number; width: number; height: number };
  /** Degrees, clockwise on the page, in (-180, 180]. */
  rotation: number;
  /** The minor axis turns the other way from the major one: the outline is drawn upside down in its frame. */
  mirrored: boolean;
  /** Which attributes placed it: the oriented axes, or the BoundingBox. */
  placedBy: "axes" | "box";
}

/** Degrees folded into (-180, 180]. */
export function normalizeBioshapeRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  const folded = ((degrees % 360) + 360) % 360;
  return folded > 180 ? folded - 360 : folded;
}

/**
 * Where and how a bioshape of a drawn type is drawn; undefined for a type that is not drawn, or one
 * whose attributes give no area to draw it in (Head3D and Tail3D alone, p alone, nothing, or a box or
 * axis under 1 px).
 *
 * Oriented axes come first when the file has them (Center3D and MajorAxisEnd3D, with MinorAxisEnd3D
 * or, without it, a minor axis as long as the major one at right angles to it), since they carry the
 * orientation: the frame is twice the major axis wide and twice the minor axis (its part at right
 * angles to the major one) high, centred on Center3D, and turned to the major axis's direction
 * (RotationAngle, which repeats it, is not read). A minor axis on the other side (counterclockwise of
 * the major one on the page) mirrors the outline. Otherwise the BoundingBox is the frame, unturned: it
 * is the area the shape occupies, so a RotationAngle given with a box alone is not applied (it would
 * turn the shape out of its own box), and the import note says so.
 */
export function bioshapePlacement(attributes: Readonly<Record<string, string>>): BioshapePlacement | undefined {
  const shape = readBioshape(attributes);
  const type = shape.type.knownName;
  if (!isDrawnBioshapeType(type)) return undefined;
  if (shape.center && shape.majorAxisEnd) {
    const c = shape.center;
    const major = { x: shape.majorAxisEnd.x - c.x, y: shape.majorAxisEnd.y - c.y };
    const minor = shape.minorAxisEnd ? { x: shape.minorAxisEnd.x - c.x, y: shape.minorAxisEnd.y - c.y } : { x: -major.y, y: major.x };
    const majorLength = Math.hypot(major.x, major.y);
    const cross = major.x * minor.y - major.y * minor.x;
    const halfWidth = cdxmlToCssPx(majorLength), halfHeight = majorLength > 0 ? cdxmlToCssPx(Math.abs(cross) / majorLength) : 0;
    if (halfWidth >= 0.5 && halfHeight >= 0.5) {
      return {
        type,
        frame: { x: cdxmlToCssPx(c.x) - halfWidth, y: cdxmlToCssPx(c.y) - halfHeight, width: 2 * halfWidth, height: 2 * halfHeight },
        rotation: normalizeBioshapeRotation(Math.atan2(major.y, major.x) * 180 / Math.PI),
        mirrored: cross < 0,
        placedBy: "axes"
      };
    }
  }
  if (shape.boundingBox) {
    const { left, top, right, bottom } = shape.boundingBox;
    if (cdxmlToCssPx(Math.abs(right - left)) < 1 || cdxmlToCssPx(Math.abs(bottom - top)) < 1) return undefined;
    return { type, frame: frameFromBounds(left, top, right, bottom), rotation: 0, mirrored: false, placedBy: "box" };
  }
  return undefined;
}

/** A per-type size parameter (CDXML points) in page space, when it is a usable positive number. */
function sizeParameter(value: string | undefined): number | undefined {
  const number = optionalNumber(value);
  return number !== undefined && number > 0 ? cdxmlToCssPx(number) : undefined;
}

/** A per-type offset (CDXML points) in page space, when it is a usable number of zero or more. */
function offsetParameter(value: string | undefined): number | undefined {
  const number = optionalNumber(value);
  return number !== undefined && number >= 0 ? cdxmlToCssPx(number) : undefined;
}

/**
 * The outline of a placed bioshape as page-space path nodes (closed), in its unrotated frame.
 * NeckWidth sets an antibody's or receptor's stem; EnzymeReceptorSize the pocket of a receptor or enzyme;
 * CylinderDistance the width of an ion channel's pore; MembraneElementSize the spacing of a membrane's
 * lipids; DNAWaveLength the length of a turn of DNA and DNAWaveOffset how far its second strand is
 * shifted along it. The other parameters (CylinderWidth, CylinderHeight, DNAWaveWidth, DNAWaveHeight, ...)
 * are kept and written back, but the frame sets those proportions.
 */
export function bioshapePathNodes(placement: BioshapePlacement, attributes: Readonly<Record<string, string>>): BioshapePathNode[] {
  const { frame } = placement;
  const nodes = bioshapeOutline(placement.type, {
    width: frame.width,
    height: frame.height,
    neckWidth: sizeParameter(attributes.NeckWidth),
    pocketWidth: sizeParameter(attributes.EnzymeReceptorSize),
    poreWidth: sizeParameter(attributes.CylinderDistance),
    elementSize: sizeParameter(attributes.MembraneElementSize),
    waveLength: sizeParameter(attributes.DNAWaveLength),
    waveOffset: offsetParameter(attributes.DNAWaveOffset),
    mirrored: placement.mirrored
  });
  return translateBioshapeNodes(nodes, { x: frame.x, y: frame.y });
}

/**
 * How much rounding a move or resize may leave in a carried node, relative to the sizes and positions
 * it was computed from. Far above the error of the few additions and multiplications a move or resize
 * makes (about 1e-16 of each), even after thousands of them, and far below any edit a person can make.
 */
const CARRIED_NODE_RELATIVE_ERROR = 1e-9;

/**
 * The import note for a drawn bioshape whose own parameters had to be changed to draw it: DNA with a
 * DNAWaveLength longer than the helix (drawn as one turn along it), or a DNAWaveOffset at or near half a
 * turn (which would lay both strands on each other; drawn a little away from it). Undefined when the
 * parameters are drawn as given. The file's attributes are written back unchanged either way.
 */
export function bioshapeParameterWarning(
  sourceFormat: "CDXML" | "CDX",
  id: string | undefined,
  placement: BioshapePlacement,
  attributes: Readonly<Record<string, string>>
): string | undefined {
  if (placement.type !== "DNA") return undefined;
  const { width, height } = placement.frame;
  const along = runsAlongWidth(width, height);
  const drawing = dnaDrawingParameters(along ? width : height, along ? height : width,
    sizeParameter(attributes.DNAWaveLength), offsetParameter(attributes.DNAWaveOffset));
  const changes = [
    ...(drawing.waveLengthShortened ? [`its DNAWaveLength (${attributes.DNAWaveLength!.trim()}) is longer than the helix, so it is drawn with one turn along its length`] : []),
    ...(drawing.offsetMovedFrom !== undefined ? [`its DNAWaveOffset (${attributes.DNAWaveOffset!.trim()}, ${formatNumber(drawing.offsetMovedFrom)} of a turn) would lay both strands on each other, so the second strand is drawn ${formatNumber(drawing.shift / drawing.turn)} of a turn along instead`] : [])
  ];
  if (!changes.length) return undefined;
  return `${sourceFormat} bioshape ${id ?? "(no id)"} (DNA) is drawn with adjusted parameters: ${changes.join("; ")}. The file's own values are saved back unchanged when you export CDXML or CDX.`;
}

/**
 * Whether `current` is `imported` carried from the frame `from` to the frame `to` (a move or a resize
 * of the whole shape, each axis scaled on its own), up to arithmetic rounding only. Each axis has its
 * own tolerance, sized to that axis's own frame side and position, so on a long thin shape a flip
 * across its thin side, or a control point dragged a fraction of a pixel, is still an edit. False when
 * a node or control point was edited, added or removed, or the shape flipped.
 */
export function bioshapeNodesFollowFrame(
  current: readonly BioshapePathNode[] | undefined,
  imported: readonly BioshapePathNode[],
  from: { x: number; y: number; width: number; height: number },
  to: { x: number; y: number; width: number; height: number }
): boolean {
  if (!current || current.length !== imported.length || from.width <= 0 || from.height <= 0) return false;
  const sx = to.width / from.width, sy = to.height / from.height;
  const toleranceX = CARRIED_NODE_RELATIVE_ERROR * (Math.max(from.width, to.width) + Math.abs(from.x) + Math.abs(to.x));
  const toleranceY = CARRIED_NODE_RELATIVE_ERROR * (Math.max(from.height, to.height) + Math.abs(from.y) + Math.abs(to.y));
  const same = (actual: Point | undefined, original: Point | undefined) => {
    if (!actual || !original) return !actual && !original;
    const x = to.x + (original.x - from.x) * sx, y = to.y + (original.y - from.y) * sy;
    return Math.abs(actual.x - x) <= toleranceX && Math.abs(actual.y - y) <= toleranceY;
  };
  return current.every((node, index) => same(node.point, imported[index].point)
    && same(node.inControl, imported[index].inControl) && same(node.outControl, imported[index].outControl));
}

/** Path nodes read back from stored metadata; undefined unless every node is well formed. */
export function storedBioshapeNodes(value: unknown): BioshapePathNode[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const point = (candidate: unknown): Point | undefined => {
    if (typeof candidate !== "object" || candidate === null) return undefined;
    const { x, y } = candidate as Record<string, unknown>;
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y) ? { x, y } : undefined;
  };
  const nodes: BioshapePathNode[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const record = entry as Record<string, unknown>;
    const at = point(record.point);
    if (!at) return undefined;
    const node: BioshapePathNode = { point: at };
    for (const key of ["inControl", "outControl"] as const) {
      if (record[key] === undefined) continue;
      const control = point(record[key]);
      if (!control) return undefined;
      node[key] = control;
    }
    nodes.push(node);
  }
  return nodes;
}
