import { CdxmlNodeType, cdxmlNodeTypeIs, isCdxmlConnectionPoint } from "./cdxmlNodeReading";

/** Shared structural gate for import, source measurements and the binary writer. */
export function abbreviationExpansionIssue(
  attributes: Record<string, string>,
  fragments: readonly { atoms: readonly Record<string, string>[]; bonds: readonly Record<string, string>[] }[],
  outerBonds: readonly Record<string, string>[],
  depth: number
): string | undefined {
  const { atoms = [], bonds = [] } = fragments[0] ?? {};
  const connectionPoints = new Set(atoms.filter(isCdxmlConnectionPoint).map(atom => atom.id ?? ""));
  const body = atoms.filter(atom => !isCdxmlConnectionPoint(atom));
  const connections = bonds.filter(bond => connectionPoints.has(bond.B ?? "") || connectionPoints.has(bond.E ?? ""));
  const attachment = connections.map(bond => connectionPoints.has(bond.B ?? "") ? bond.E : bond.B).find(id => id !== undefined);
  const chargeValue = Number(attributes.Charge);
  const charge = Number.isInteger(chargeValue) ? chargeValue : 0;
  if (fragments.length !== 1) return "it carries more than one expanded fragment.";
  if (depth > 4) return "its nesting exceeds the supported abbreviation depth.";
  if (cdxmlNodeTypeIs(attributes, CdxmlNodeType.AnonymousAlternativeGroup, CdxmlNodeType.NamedAlternativeGroup)) {
    return `NodeType="${attributes.NodeType}" carries alternative-group semantics that cannot be represented as a native superatom.`;
  }
  if (charge !== 0) return `its charge ${charge} cannot be assigned to a nested atom without guessing.`;
  if (!body.length) return "it carries no atoms to expand.";
  if (connectionPoints.size > 1) return `it attaches at ${connectionPoints.size} points, and which bond meets which atom cannot be read from the file.`;
  const sharedId = body.map(atom => atom.id).find(id => id !== undefined && id !== "" && connectionPoints.has(id));
  if (sharedId !== undefined) return `its external connection point shares id ${sharedId} with an atom inside it, so which bond is the attachment cannot be read from the file.`;
  if (connections.length > connectionPoints.size) return "its external connection point does not have exactly one attachment bond.";
  if (attachment !== undefined && !body.some(atom => atom.id === attachment)) return "its attachment bond does not reach a body atom.";
  if (outerBonds.some(bond => bond.B === attributes.id || bond.E === attributes.id) && attachment === undefined) {
    return "it has no attachment bond connecting its body to the outer drawing.";
  }
  if (attributes.Isotope !== undefined || (attributes.Radical !== undefined && !["None", "0"].includes(attributes.Radical))) {
    return "its wrapper isotope or radical cannot be assigned to a nested atom without guessing.";
  }
}
