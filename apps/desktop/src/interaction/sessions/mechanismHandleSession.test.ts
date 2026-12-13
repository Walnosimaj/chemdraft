import type { ChemDraftDocument, MechanismArrowObject, MoleculeObject } from "@chemdraft/chem-core";
import type { PointerEvent } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ClientPoint } from "../../documentWindow/types/canvasTypes";
import {
  applyMechanismArrowControlPoint,
  createMechanismArrowBetween,
  createPhase4Document,
  insertNativeSingleBondMolecule
} from "../../documentWorkflow";
import {
  mechanismHandleBindingAtPress,
  mechanismHandleDragCancel,
  mechanismHandleDragEnd,
  mechanismHandleDragMove,
  mechanismHandleDragStart,
  type MechanismHandleDrag
} from "./mechanismHandleSession";

type StubEvent = PointerEvent<HTMLButtonElement> & {
  preventDefault: ReturnType<typeof vi.fn>;
  stopPropagation: ReturnType<typeof vi.fn>;
};

function stubEvent(overrides: Partial<StubEvent> = {}): StubEvent {
  const currentTarget = { name: "handle" } as unknown as HTMLButtonElement;
  return {
    button: 0,
    pointerId: 7,
    clientX: 300,
    clientY: 90,
    currentTarget,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides
  } as unknown as StubEvent;
}

function stubHost(document: ChemDraftDocument) {
  return {
    mechanismHandleDragRef: { current: null as MechanismHandleDrag | null },
    documentRef: { current: document },
    captureGesturePointer: vi.fn((_owner: Element | null | undefined, _pointerId: number) => undefined),
    pagePointFromPointerEvent: vi.fn((_event: { clientX: number; clientY: number }): ClientPoint | undefined => ({ x: 300, y: 90 })),
    replacePresentDocument: vi.fn((_update: (current: ChemDraftDocument) => ChemDraftDocument) => undefined),
    commitDocumentHistoryFrom: vi.fn((_startDocument: ChemDraftDocument, _nextDocument: ChemDraftDocument) => undefined),
    setStatus: vi.fn((_status: string) => undefined)
  };
}

function stubBinding() {
  return {
    documentKey: vi.fn(() => "tab-1"),
    ownerAtGestureStart: vi.fn((_pointerId: number) => undefined)
  };
}

function expectBindingUnused(binding: ReturnType<typeof stubBinding>) {
  expect(binding.documentKey).not.toHaveBeenCalled();
  expect(binding.ownerAtGestureStart).not.toHaveBeenCalled();
}

function arrowFixture() {
  let b = insertNativeSingleBondMolecule(createPhase4Document("Arrow edit B"), { x: 150, y: 150 });
  const source = b.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
  b = insertNativeSingleBondMolecule(b, { x: 350, y: 150 });
  const target = b.pages[0].objects.find((object): object is MoleculeObject =>
    object.type === "molecule" && object.id !== source.id)!;
  b = createMechanismArrowBetween(b, "full-headed",
    { kind: "atom", objectId: source.id, atomId: source.atoms[0].id },
    { kind: "atom", objectId: target.id, atomId: target.atoms[0].id });
  const arrow = b.pages[0].objects.find((object): object is MechanismArrowObject => object.type === "mechanism-arrow")!;
  const P0 = arrow.controlPoints[0]!;
  const P1 = arrow.controlPoints[1]!;
  expect(arrow.controlPoints).toHaveLength(2);
  expect(arrow.controlPoints).toEqual([P0, P1]);
  return { document: b, source, target, arrow, arrowId: arrow.id, P0, P1 };
}

function arm(host: ReturnType<typeof stubHost>, fixture: ReturnType<typeof arrowFixture>) {
  host.mechanismHandleDragRef.current = {
    pointerId: 7,
    objectId: fixture.arrowId,
    controlIndex: 1,
    startDocument: fixture.document
  };
}

function controls(document: ChemDraftDocument, arrowId: string) {
  const arrow = document.pages[0].objects.find((object): object is MechanismArrowObject =>
    object.type === "mechanism-arrow" && object.id === arrowId);
  if (!arrow) throw new Error(`Expected mechanism arrow ${arrowId}.`);
  return arrow.controlPoints;
}

function chemistrySnapshot(document: ChemDraftDocument) {
  const objects = document.pages.flatMap(page => page.objects);
  const molecules = objects.filter((object): object is MoleculeObject => object.type === "molecule");
  return {
    objectIds: objects.map(object => object.id).sort(),
    molecules: molecules.sort((a, b) => a.id.localeCompare(b.id)).map(molecule => ({
      id: molecule.id,
      atomCount: molecule.atoms.length,
      bondCount: molecule.bonds.length,
      atoms: [...molecule.atoms].sort((a, b) => a.id.localeCompare(b.id)).map(atom => ({
        id: atom.id,
        element: atom.element,
        formalCharge: atom.formalCharge,
        markRadicals: atom.markRadicals ?? 0
      })),
      bonds: [...molecule.bonds].sort((a, b) => a.id.localeCompare(b.id)).map(bond => ({
        id: bond.id,
        order: bond.order
      }))
    }))
  };
}

describe("mechanismHandleSession", () => {
  it("start ignores a press of another button", () => {
    const fixture = arrowFixture();
    const host = stubHost(fixture.document);
    const binding = stubBinding();
    const event = stubEvent({ button: 2 });

    mechanismHandleDragStart(host, binding, fixture.arrowId, 1, event);

    expect(host.mechanismHandleDragRef.current).toBeNull();
    expect(host.captureGesturePointer).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expectBindingUnused(binding);
  });

  it("start records the pointer, the control and the start document and captures the handle", () => {
    const fixture = arrowFixture();
    const host = stubHost(fixture.document);
    const binding = stubBinding();
    const event = stubEvent();

    mechanismHandleDragStart(host, binding, fixture.arrowId, 1, event);

    expect(host.mechanismHandleDragRef.current).toEqual({
      pointerId: 7,
      objectId: fixture.arrowId,
      controlIndex: 1,
      startDocument: fixture.document,
      // A bare press shows nothing: the preview registry registers the arrow edit at its first move.
      previewing: false
    });
    expect(host.mechanismHandleDragRef.current?.startDocument).toBe(host.documentRef.current);
    expect(host.captureGesturePointer).toHaveBeenCalledOnce();
    expect(host.captureGesturePointer).toHaveBeenCalledWith(event.currentTarget, 7);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expectBindingUnused(binding);
  });

  it("move ignores another pointer or unavailable page conversion", () => {
    const fixture = arrowFixture();
    const host = stubHost(fixture.document);
    const binding = stubBinding();
    arm(host, fixture);

    mechanismHandleDragMove(host, binding, stubEvent({ pointerId: 8 }));

    expect(host.pagePointFromPointerEvent).not.toHaveBeenCalled();
    expect(host.replacePresentDocument).not.toHaveBeenCalled();

    host.pagePointFromPointerEvent.mockReturnValue(undefined);
    mechanismHandleDragMove(host, binding, stubEvent());

    expect(host.pagePointFromPointerEvent).toHaveBeenCalledOnce();
    expect(host.replacePresentDocument).not.toHaveBeenCalled();
    expectBindingUnused(binding);
  });

  it("move installs the moved control point without recording", () => {
    const fixture = arrowFixture();
    const before = structuredClone(fixture.document);
    const host = stubHost(fixture.document);
    const binding = stubBinding();
    arm(host, fixture);

    mechanismHandleDragMove(host, binding, stubEvent());

    expect(host.replacePresentDocument).toHaveBeenCalledOnce();
    const update = host.replacePresentDocument.mock.calls[0]![0];
    const moved = update(fixture.document);
    expect(moved).not.toBe(fixture.document);
    expect(controls(moved, fixture.arrowId)).toEqual([fixture.P0, { x: 300, y: 90 }]);
    expect(chemistrySnapshot(moved)).toEqual(chemistrySnapshot(before));
    expect(moved).toEqual(applyMechanismArrowControlPoint(fixture.document, fixture.arrowId, 1, { x: 300, y: 90 }));
    expect(host.commitDocumentHistoryFrom).not.toHaveBeenCalled();
    expectBindingUnused(binding);
  });

  it("end commits a changed drawing once with the status Adjusted electron push arrow", () => {
    const fixture = arrowFixture();
    const before = structuredClone(fixture.document);
    const host = stubHost(fixture.document);
    const binding = stubBinding();
    arm(host, fixture);
    const moved = applyMechanismArrowControlPoint(fixture.document, fixture.arrowId, 1, { x: 300, y: 90 });
    expect(moved).not.toBe(fixture.document);
    expect(controls(moved, fixture.arrowId)).toEqual([fixture.P0, { x: 300, y: 90 }]);
    expect(chemistrySnapshot(moved)).toEqual(chemistrySnapshot(before));
    host.documentRef.current = moved;

    mechanismHandleDragEnd(host, binding, stubEvent());

    expect(host.commitDocumentHistoryFrom).toHaveBeenCalledOnce();
    expect(host.commitDocumentHistoryFrom).toHaveBeenCalledWith(fixture.document, host.documentRef.current);
    const [startDocument, presentDocument] = host.commitDocumentHistoryFrom.mock.calls[0]!;
    expect(startDocument).toBe(fixture.document);
    expect(presentDocument).toBe(host.documentRef.current);
    expect(host.setStatus).toHaveBeenCalledOnce();
    expect(host.setStatus).toHaveBeenCalledWith("Adjusted electron push arrow");
    expect(host.commitDocumentHistoryFrom.mock.invocationCallOrder[0]!).toBeLessThan(host.setStatus.mock.invocationCallOrder[0]!);
    expect(host.mechanismHandleDragRef.current).toBeNull();
    expectBindingUnused(binding);
  });

  it("cancel restores the start document without committing or explicitly releasing capture", () => {
    const fixture = arrowFixture();
    const host = stubHost(fixture.document);
    const binding = stubBinding();
    arm(host, fixture);
    host.documentRef.current = applyMechanismArrowControlPoint(fixture.document, fixture.arrowId, 1, { x: 300, y: 90 });

    // Regression for arrow-handle-cancel-commits-curve: pointercancel restores instead of recording a step.
    mechanismHandleDragCancel(host, binding, stubEvent());

    expect(host.mechanismHandleDragRef.current).toBeNull();
    expect(host.replacePresentDocument).toHaveBeenCalledOnce();
    const update = host.replacePresentDocument.mock.calls[0]![0];
    expect(update(host.documentRef.current)).toBe(fixture.document);
    expect(host.commitDocumentHistoryFrom).not.toHaveBeenCalled();
    expect(host.captureGesturePointer).not.toHaveBeenCalled();
    expect(host.setStatus).toHaveBeenCalledOnce();
    expect(host.setStatus).toHaveBeenCalledWith("Electron push arrow edit canceled");
    expectBindingUnused(binding);
  });

  it("end without a change clears the slot and records nothing", () => {
    const fixture = arrowFixture();
    const host = stubHost(fixture.document);
    const binding = stubBinding();
    arm(host, fixture);

    mechanismHandleDragEnd(host, binding, stubEvent());

    expect(host.mechanismHandleDragRef.current).toBeNull();
    expect(host.documentRef.current).toBe(fixture.document);
    expect(host.commitDocumentHistoryFrom).not.toHaveBeenCalled();
    expect(host.setStatus).not.toHaveBeenCalled();
    expectBindingUnused(binding);
  });

  it("end for another pointer changes nothing", () => {
    const fixture = arrowFixture();
    const host = stubHost(fixture.document);
    const binding = stubBinding();
    arm(host, fixture);
    const armed = host.mechanismHandleDragRef.current;

    mechanismHandleDragEnd(host, binding, stubEvent({ pointerId: 8 }));

    expect(host.mechanismHandleDragRef.current).toBe(armed);
    expect(host.documentRef.current).toBe(fixture.document);
    expect(host.commitDocumentHistoryFrom).not.toHaveBeenCalled();
    expect(host.setStatus).not.toHaveBeenCalled();
    expectBindingUnused(binding);
  });

  it("the press binding keeps the press-time tab key and owner", () => {
    const fixture = arrowFixture();
    const host = stubHost(fixture.document);
    const owners = new Map<number, Element>();
    host.captureGesturePointer.mockImplementation((owner, pointerId) => {
      if (owner) owners.set(pointerId, owner);
    });
    const tab = { current: "tab-1" };
    const event = stubEvent();
    const binding = mechanismHandleBindingAtPress(tab.current, event.currentTarget);

    mechanismHandleDragStart(host, binding, fixture.arrowId, 1, event);
    expect(owners.get(7)).toBe(event.currentTarget);

    tab.current = "tab-2";
    owners.delete(7);

    expect(binding.documentKey()).toBe("tab-1");
    expect(binding.ownerAtGestureStart(7)).toBe(event.currentTarget);
  });
});
