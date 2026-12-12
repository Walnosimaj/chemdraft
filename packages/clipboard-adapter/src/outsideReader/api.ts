// The graph entry points of the strict reader, shaped like the release reader's graph parser and
// format detector.
import type { ClipboardMolfileFormat, ClipboardTransferWarning, ParsedMolfileGraph } from "../index";
import { OutsideReaderError, outsideReaderIncomplete, readerIssue } from "./issues";
import { notMolfileIssue, outsideRecordFormat, readOutsideCtab, readOutsideDeclaredCounts, readOutsideMolfile } from "./read";
import type { OutsideCtab, OutsideMolRecord } from "./result";
import { countMismatchText } from "./v3000Table";

export { readOutsideMolText } from "./read";

/**
 * The graph has no field for an R# atom's R-group numbers (V2000 `M  RGP`, V3000 `RGROUPS=`); the
 * record keeps them in its metadata, and the graph-only result names each one it drops.
 */
function rGroupWarnings(record: OutsideMolRecord): ClipboardTransferWarning[] {
  const version = record.format === "molfile-v3000" ? "V3000" : "V2000";
  return record.metadata.rGroups.map(({ atom, values }) => ({
    code: "clipboard.rgroup_not_kept",
    message:
      `${version} atom ${atom} has ${values.length === 1 ? "R-group" : "R-groups"} ${values.join(", ")}; ` +
      "the R-group number is not kept in the editable molecule."
  }));
}

function recordGraph(record: OutsideMolRecord, includeZ: boolean): ParsedMolfileGraph {
  const graph = includeZ ? record.depthGraph : record.graph;
  if (!graph) throw new OutsideReaderError(outsideReaderIncomplete("checked 3D paste"));
  const dropped = rGroupWarnings(record);
  return dropped.length === 0 ? graph : { ...graph, warnings: [...graph.warnings, ...dropped] };
}

/**
 * The graph of MOL text, or of SD text holding one structure. RXN text is no molfile; every
 * refusal is thrown as an OutsideReaderError carrying its issue.
 */
export function readOutsideMolfileGraph(text: string, { includeZ = false } = {}): ParsedMolfileGraph {
  const result = readOutsideMolfile(text, { hasDepth: () => includeZ });
  switch (result.kind) {
    case "refusal":
      throw new OutsideReaderError(result.issue);
    case "mol":
      return recordGraph(result.record, includeZ);
    case "sdf": {
      const structures = result.records.flatMap((record) => (record.structure ? [record.structure] : []));
      if (structures.length >= 2) {
        throw new OutsideReaderError(
          readerIssue({
            code: "clipboard.sdf_multiple_structures",
            prefix: "MOL paste refused: ",
            detail: `the payload holds ${structures.length} structures; read it as SDF to keep every record.`
          })
        );
      }
      const [structure] = structures;
      if (!structure) throw new OutsideReaderError(notMolfileIssue());
      return recordGraph(structure, includeZ);
    }
    case "rxn":
      throw new OutsideReaderError(notMolfileIssue());
  }
}

export function detectOutsideMolfileFormat(text: string): ClipboardMolfileFormat | undefined {
  return outsideRecordFormat(text);
}

/** The connection table of MOL text: its format, and the place and records of the table. */
export type MolfileCtab = OutsideCtab & { format: ClipboardMolfileFormat };

/**
 * The connection table of MOL text, framed only: `begin` (0-based) the V2000 counts line or
 * `M  V30 BEGIN CTAB`, `end` the terminator, `records` every record strictly between (1-based
 * `line`; V2000 text verbatim, alias text marked `data`; V3000 text joined, without `M  V30`).
 * Throws the framing refusal as an OutsideReaderError.
 */
export function readMolfileCtab(text: string): MolfileCtab {
  const ctab = readOutsideCtab(text);
  if ("issue" in ctab) throw new OutsideReaderError(ctab.issue);
  return { format: ctab.format, begin: ctab.begin, end: ctab.end, records: ctab.records };
}

/**
 * Checks a molecule's atom and bond counts against the counts the source's table declares,
 * whichever reader built the molecule. Throws the framing or counts refusal, or the count text.
 */
export function assertMolfilePasteCounts(text: string, molecule: { atoms: readonly unknown[]; bonds: readonly unknown[] }): void {
  const declared = readOutsideDeclaredCounts(text);
  if ("issue" in declared) throw new OutsideReaderError(declared.issue);
  const produced = { atoms: molecule.atoms.length, bonds: molecule.bonds.length };
  if (declared.atoms === produced.atoms && declared.bonds === produced.bonds) return;
  throw new OutsideReaderError(readerIssue({
    code: "clipboard.count_mismatch",
    prefix: "",
    detail: countMismatchText(declared.format === "molfile-v3000" ? "V3000" : "V2000", declared, produced)
  }));
}
