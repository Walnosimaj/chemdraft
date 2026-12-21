import { applyPatch, type ChemDraftDocument } from "@chemdraft/chem-core";
import { phase4Timestamp, type PagePoint } from "@chemdraft/document-workflow-core";
import { findDocumentObject } from "./documentWindow/documentLookup";

/**
 * What the chemical conversions of a Text tool box that was dragged out read (text-drag-out-ion-anchor): `document` with
 * text box `objectId` moved, nothing else changed, so that its centre is the drag-out's press point `press`.
 *
 * The drag-out leaves the box a frame that depends on the order of the gesture: typing ends it at the last move's
 * frame, a release first installs the release's frame. The conversions read the box's frame (a stand-alone ion such
 * as "Zn2+", or a naked atom, is made at its centre, and a loose charge sign beside that point refuses the ion), so the
 * two orders gave different chemistry. Read here, every conversion has the press point as its one anchor, as the
 * relabel target lookup already has. The moved box is only read: a conversion removes it, and a refusal keeps the box
 * in the drawing where it is. Undefined box (or not text): `document` as it is.
 */
export function textBoxCenteredOn(document: ChemDraftDocument, objectId: string, press: PagePoint): ChemDraftDocument {
  const box = findDocumentObject(document, objectId);
  if (box?.type !== "text") return document;
  const x = press.x - box.width / 2;
  const y = press.y - box.height / 2;
  if (x === box.x && y === box.y) return document;
  return applyPatch(document, { op: "updateObject", objectId, changes: { x, y } }, { now: phase4Timestamp });
}
