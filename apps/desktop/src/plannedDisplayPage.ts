import type { DocumentPage, MoleculeBond } from "@chemdraft/chem-core";
import type { commitNativeAtomLabelTarget } from "./documentWorkflow";

type LabelPreview = ReturnType<typeof commitNativeAtomLabelTarget>;
type DoubleBondPreview = { objectId: string; bondId: string; side: NonNullable<MoleculeBond["display"]>["doubleBondSide"] };

/** A display-only attachment replaces just its molecule. Ordinary relabel drafts already
 * live on the input page, so retain its identity (including when the commit plan relabels).
 * `plannedMarks`, a planned page (a held Bond tool drag's release), shows each electron mark of
 * the page as that page has it, by id; nothing else of it is shown. */
export function planDisplayPage(
  page: DocumentPage,
  labelPreview?: LabelPreview,
  doubleBondPreview?: DoubleBondPreview,
  plannedMarks?: DocumentPage
): DocumentPage {
  let result = page;
  if (labelPreview?.target.kind === "atom") {
    const target = labelPreview.target;
    const source = page.objects.find(object => object.id === target.objectId);
    const preview = labelPreview.document.pages[0].objects.find(object => object.id === target.objectId);
    if (source?.type === "molecule" && preview?.type === "molecule" &&
        !source.atoms.some(atom => atom.id === target.atomId)) {
      const planned = new Map(labelPreview.document.pages[0].objects.map(object => [object.id, object]));
      result = { ...page, objects: page.objects.map(object => object.id === source.id || object.type === "electron-mark" ? planned.get(object.id) ?? object : object) };
    }
  }
  if (plannedMarks && plannedMarks !== result) {
    const planned = new Map(plannedMarks.objects.flatMap(object => object.type === "electron-mark" ? [[object.id, object] as const] : []));
    let changed = false;
    const objects = result.objects.map(object => {
      const mark = object.type === "electron-mark" ? planned.get(object.id) : undefined;
      if (!mark || mark === object) return object;
      changed = true;
      return mark;
    });
    if (changed) result = { ...result, objects };
  }
  if (!doubleBondPreview) return result;
  return {
    ...result,
    objects: result.objects.map(object => object.type !== "molecule" || object.id !== doubleBondPreview.objectId
      ? object
      : { ...object, bonds: object.bonds.map(bond => bond.id === doubleBondPreview.bondId && bond.order === "double"
        ? { ...bond, display: { ...(bond.display ?? {}), doubleBondSide: doubleBondPreview.side } }
        : bond) })
  };
}
