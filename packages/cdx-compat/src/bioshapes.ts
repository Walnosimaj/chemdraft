import type { Point } from "@chemdraft/chem-core";
import { PROPS } from "./cdxTags";
import { cdxmlToCssPx, formatNumber } from "./coordinates";
import { elementView, type OrderedXmlNode, type OrderedXmlTree } from "./cdxmlXml";
import { ChemDraftObjectTagPrefix } from "./cdxmlText";

/**
 * CDX/CDXML `<bioshape>` objects (object tag 0x8025): biological drawings such as an antibody, a
 * receptor or a ribosome. ChemDraft does not draw them yet; it shows each as a placeholder box and
 * writes its source attributes back on every CDXML and CDX export, so a figure that passes through
 * ChemDraft keeps them. The reader that opens the written file draws its own art for the type.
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
 * The import warning: what the placeholder stands for, and that export writes it back. The exceptions
 * (children a bioshape cannot hold, a type binary CDX cannot store) are each reported by export.
 */
export function bioshapeImportWarning(sourceFormat: "CDXML" | "CDX", id: string | undefined, attributes: Readonly<Record<string, string>>): string {
  const type = bioshapeType(attributes.BioShapeType);
  const reason = type.knownName ? "ChemDraft does not draw this bioshape type yet"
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

/**
 * The children a written bioshape keeps: its object tags (not ChemDraft's own, which belong to the
 * document envelope). Anything else is reported by name so export can warn about it; whitespace and
 * comments are not content.
 */
export function bioshapeChildrenForExport(children: OrderedXmlTree): { kept: OrderedXmlNode[]; dropped: string[] } {
  const kept: OrderedXmlNode[] = [];
  const dropped: string[] = [];
  for (const node of children) {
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
    if (element.name === "objecttag" && element.attributes.Name?.startsWith(ChemDraftObjectTagPrefix) !== true) kept.push(node);
    else dropped.push(`<${element.name}>`);
  }
  return { kept, dropped };
}
