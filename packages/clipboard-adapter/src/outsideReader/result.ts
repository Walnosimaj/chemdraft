// Result types of the strict reader for MOL, SDF and RXN text from outside the app.
// Pure data: no module state.
import type { ClipboardMolfileFormat, ParsedMolfileGraph } from "../index";

/** What the framing pass and the table readers learned about a record's frame. */
export type FrameFacts = {
  header: boolean;
  maps: boolean;
  enhanced: boolean;
  groupTypes: string[];
  queries: boolean;
  unknownOrder: boolean;
  multicenter: boolean;
  z: (number | undefined)[];
};

export function emptyFrameFacts(): FrameFacts {
  return {
    header: false,
    maps: false,
    enhanced: false,
    groupTypes: [],
    queries: false,
    unknownOrder: false,
    multicenter: false,
    z: []
  };
}

export type ReaderIssue = {
  code: string;
  prefix: "" | "MOL paste refused: " | "3D MOL paste refused: ";
  detail: string;
  message: string;
  desktop: string;
  line?: number;
  atom?: number;
  bond?: number;
  record?: { ordinal: number; total: number };
  block?: { ordinal: number; label: string };
  frame?: FrameFacts;
  /** The inner issue of a refused RXN block, unchanged. */
  cause?: ReaderIssue;
};

export type OutsideDepthAtomRow = {
  number: number;
  element: string;
  z?: number;
  mapped: boolean;
};

export type OutsideDepthBondRow = {
  number: number;
  fromIndex: number;
  toIndex: number;
  orderCode: number;
  stereoCode: number;
};

/** The table the checked 3D paste reads: the same members as the release reader's paste table. */
export interface OutsideDepthTable {
  source?: string;
  format: ClipboardMolfileFormat;
  atoms: OutsideDepthAtomRow[];
  bonds: OutsideDepthBondRow[];
  unexpectedAtoms?: { z?: number }[];
  groupTypes: string[];
  enhancedStereo: boolean;
  atomLists: boolean;
  countMismatch: boolean;
  unreadRecords: boolean;
  stereoWitness(wedgeRow?: number): string;
}

/** R-group assignments and alias texts the source gives, by 1-based atom number. */
export type OutsideMetadata = {
  rGroups: { atom: number; values: number[] }[];
  aliases: { atom: number; text: string }[];
};

/**
 * `begin`, `end`: record-relative 0-based lines of the V2000 counts line or `M  V30 BEGIN CTAB`,
 * and of the terminator. `line` is 1-based; V3000 `text` is joined and has no `M  V30` prefix;
 * `data` marks alias text.
 */
export type OutsideCtab = {
  begin: number;
  end: number;
  records: { line: number; text: string; data?: true }[];
};

export type OutsideMolRecord = {
  format: ClipboardMolfileFormat;
  text: string;
  /** 0-based index in the whole normalized text of the record's first line; 0 for MOL text. */
  lineOffset: number;
  /** The flat graph: no z. */
  graph: ParsedMolfileGraph;
  depth: boolean;
  /** The graph with z on every atom. */
  depthGraph?: ParsedMolfileGraph;
  table: OutsideDepthTable;
  /** Nonzero atom-map numbers in atom order. */
  atomMaps: number[];
  metadata: OutsideMetadata;
  frame: FrameFacts;
  ctab: OutsideCtab;
};

export type OutsideSdRecord = {
  ordinal: number;
  dataFields: string[];
  structure?: OutsideMolRecord;
};

export type OutsideRxnBlock = OutsideMolRecord & {
  blockIndex: number;
  role: "reactant" | "product" | "agent";
  label: string;
};

export type OutsideReadResult =
  | { kind: "mol"; record: OutsideMolRecord }
  | { kind: "sdf"; total: number; records: OutsideSdRecord[] }
  | { kind: "rxn"; counts: { reactants: number; products: number; agents: number }; blocks: OutsideRxnBlock[] }
  | { kind: "refusal"; issue: ReaderIssue };
