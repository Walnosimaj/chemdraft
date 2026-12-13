/**
 * The arrow edit: dragging one round handle of an electron push arrow moves that control point.
 * Moved as identical text from the main window (stage 2 pilot). The window keeps the slot, the four
 * useCallback shells and their dependency arrays, and passes in what each body reads, under the same
 * names. Nothing here is module-level state: every value belongs to the window that passes it.
 * `binding` holds the showing tab's id and the press target, both fixed at the press, passed for
 * the next release; no body reads it.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import type { PointerEvent } from "react";

import type { ClientPoint } from "../../documentWindow/types/canvasTypes";
import { applyMechanismArrowControlPoint } from "../../documentWorkflow";
import type { InteractionSessionBinding } from "./types";

/** The arrow-edit slot's value, as the main window declares it inline. */
export interface MechanismHandleDrag {
  pointerId: number;
  objectId: string;
  controlIndex: number;
  startDocument: ChemDraftDocument;
  /** The first move installed its preview; a bare press shows nothing (the preview registry). */
  previewing?: boolean;
}

/** What the four bodies read from the window that owns the drag. */
export interface MechanismHandleSessionHost {
  mechanismHandleDragRef: { current: MechanismHandleDrag | null };
  documentRef: { readonly current: ChemDraftDocument };
  captureGesturePointer: (owner: Element | null | undefined, pointerId: number) => void;
  pagePointFromPointerEvent: (event: { clientX: number; clientY: number }) => ClientPoint | undefined;
  replacePresentDocument: (update: (current: ChemDraftDocument) => ChemDraftDocument) => unknown;
  commitDocumentHistoryFrom: (startDocument: ChemDraftDocument, nextDocument: ChemDraftDocument) => unknown;
  setStatus: (status: string) => void;
}

export function mechanismHandleDragStart(
  host: Pick<MechanismHandleSessionHost, "mechanismHandleDragRef" | "documentRef" | "captureGesturePointer">,
  binding: InteractionSessionBinding,
  objectId: string,
  controlIndex: number,
  event: PointerEvent<HTMLButtonElement>
): void {
  const { mechanismHandleDragRef, documentRef, captureGesturePointer } = host;
  if (event.button !== 0) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  mechanismHandleDragRef.current = {
    pointerId: event.pointerId,
    objectId,
    controlIndex,
    startDocument: documentRef.current,
    previewing: false
  };
  captureGesturePointer(event.currentTarget, event.pointerId);
}

export function mechanismHandleDragMove(
  host: Pick<MechanismHandleSessionHost, "mechanismHandleDragRef" | "pagePointFromPointerEvent" | "replacePresentDocument">,
  binding: InteractionSessionBinding | undefined,
  event: PointerEvent<HTMLButtonElement>
): void {
  const { mechanismHandleDragRef, pagePointFromPointerEvent, replacePresentDocument } = host;
  const drag = mechanismHandleDragRef.current;
  if (!drag || drag.pointerId !== event.pointerId) {
    return;
  }
  event.stopPropagation();
  const point = pagePointFromPointerEvent(event);
  if (!point) {
    return;
  }
  drag.previewing = true;
  replacePresentDocument((current) => applyMechanismArrowControlPoint(current, drag.objectId, drag.controlIndex, point));
}

export function mechanismHandleDragCancel(
  host: Pick<MechanismHandleSessionHost, "mechanismHandleDragRef" | "replacePresentDocument" | "setStatus">,
  binding: InteractionSessionBinding | undefined,
  event: PointerEvent<HTMLButtonElement>
): void {
  const { mechanismHandleDragRef, replacePresentDocument, setStatus } = host;
  const drag = mechanismHandleDragRef.current;
  if (!drag || drag.pointerId !== event.pointerId) {
    return;
  }
  event.stopPropagation();
  mechanismHandleDragRef.current = null;
  replacePresentDocument(() => drag.startDocument);
  setStatus("Electron push arrow edit canceled");
}

export function mechanismHandleDragEnd(
  host: Pick<MechanismHandleSessionHost, "mechanismHandleDragRef" | "documentRef" | "commitDocumentHistoryFrom" | "setStatus">,
  binding: InteractionSessionBinding | undefined,
  event: PointerEvent<HTMLButtonElement>
): void {
  const { mechanismHandleDragRef, documentRef, commitDocumentHistoryFrom, setStatus } = host;
  const drag = mechanismHandleDragRef.current;
  if (!drag || drag.pointerId !== event.pointerId) {
    return;
  }
  event.stopPropagation();
  mechanismHandleDragRef.current = null;
  if (documentRef.current !== drag.startDocument) {
    commitDocumentHistoryFrom(drag.startDocument, documentRef.current);
    setStatus("Adjusted electron push arrow");
  }
}

/** Built once at the press from the values given, never from a live lookup. */
export function mechanismHandleBindingAtPress(documentKey: string, owner: Element): InteractionSessionBinding {
  return { documentKey: () => documentKey, ownerAtGestureStart: () => owner };
}
