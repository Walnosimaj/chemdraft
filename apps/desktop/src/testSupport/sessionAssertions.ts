import { expect } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { moleculeIdentity, mountSessionHost, type MountSessionHostOptions, type SessionCaptureOwnerKind,
  type SessionHost, type SessionPoint, type SessionPointerInit, type SessionPointerType } from "./sessionDrivers";

/** Runs with a disposed host even on failure; it does not suppress the callback's error. */
export async function withSessionHost<T>(options: MountSessionHostOptions, run: (host: SessionHost) => Promise<T> | T): Promise<T> {
  const host = await mountSessionHost(options);
  let failed = false;
  try { return await run(host); }
  catch (error) { failed = true; throw error; }
  finally {
    try { await host.dispose(); } catch (error) { if (!failed) throw error; }
  }
}

/** Proves current capture and its kind, not how a previous capture ended. */
export function expectHeld(host: SessionHost, pointerId: number, kind: SessionCaptureOwnerKind): Element | undefined {
  const owner = host.captures.owner(pointerId);
  if (kind === "none") {
    expect(owner).toBeUndefined();
    expect(host.captures.sets.some(record => record.pointerId === pointerId)).toBe(false);
    return undefined;
  }
  expect(owner).toBeDefined();
  if (!owner) throw new Error(`Pointer ${pointerId} has no owner`);
  expect(owner.isConnected).toBe(true);
  const actual = owner === host.page() ? "page" : owner.hasAttribute("data-object-id") ? "object" : "handle";
  expect(actual).toBe(kind);
  expect(host.captures.sets.some(record => record.pointerId === pointerId && record.element === owner)).toBe(true);
  return owner;
}

/** Proves capture has ended in the requested way, not that the owner remains connected. */
export function expectReleased(host: SessionHost, pointerId: number, how: "release" | "pointerup" | "pointercancel" | "lost" | "any"): Element {
  expect(host.captures.owner(pointerId)).toBeUndefined();
  const record = how === "release" ? host.captures.releases.find(item => item.pointerId === pointerId)
    : how === "any" ? host.captures.releases.find(item => item.pointerId === pointerId) ?? host.captures.implicitDrops.find(item => item.pointerId === pointerId)
      : host.captures.implicitDrops.find(item => item.pointerId === pointerId && item.cause === how);
  expect(record).toBeDefined();
  if (!record) throw new Error(`No ${how} capture ending for pointer ${pointerId}`);
  return record.element;
}

async function witnessPointer(host: SessionHost, target: Element, type: SessionPointerType, pointerId: number, send: () => Promise<void>) {
  expect(target.isConnected).toBe(true);
  const events: Event[] = [];
  const listener = (event: Event) => { if ((event as PointerEvent).pointerId === pointerId) events.push(event); };
  host.container.addEventListener(type, listener, true);
  try {
    await send();
    expect(events).toHaveLength(1);
    expect(events[0].target).toBe(target);
    return { defaultPrevented: events[0].defaultPrevented };
  } finally { host.container.removeEventListener(type, listener, true); }
}

/** Proves one pointer event reached the connected target; it does not prove a handler changed state. */
export async function sendWitnessed(host: SessionHost, target: Element, type: SessionPointerType, point: SessionPoint, pointerId: number, init?: SessionPointerInit) {
  return witnessPointer(host, target, type, pointerId, () => host.pointer(target, type, point, pointerId, init));
}

/** Proves owner routing and delivery, not the effect of the event. */
export async function sendToOwnerWitnessed(host: SessionHost, type: SessionPointerType, point: SessionPoint, pointerId: number, init?: SessionPointerInit) {
  const owner = host.captures.owner(pointerId);
  const target = owner?.isConnected ? owner : host.page();
  const result = await witnessPointer(host, target, type, pointerId, () => host.pointerToOwner(type, point, pointerId, init));
  return { target, ...result };
}

/** Proves one keydown reached the active element and reports cancellation; it does not send keyup. */
export async function keyWitnessed(host: SessionHost, key: string, init?: KeyboardEventInit) {
  const target = window.document.activeElement ?? window.document.body;
  const events: KeyboardEvent[] = [];
  const listener = (event: KeyboardEvent) => { if (event.key === key) events.push(event); };
  window.addEventListener("keydown", listener, true);
  try {
    await host.key(key, init);
    expect(events).toHaveLength(1);
    expect(events[0].target).toBe(target);
    return { defaultPrevented: events[0].defaultPrevented };
  } finally { window.removeEventListener("keydown", listener, true); }
}

/** Reads the present state without dispatching or walking history. */
export function readState(host: SessionHost) {
  return { tabId: host.activeTabId(), document: host.document(), status: host.status(), dirty: host.dirty(), canUndo: host.canUndo(), canRedo: host.canRedo() };
}

/** Proves depths and optional labels, not unchanged status or unsaved state: the walk changes the status line and may change the unsaved flag. Assert both from before, never after. */
export async function expectHistory(host: SessionHost, expected: { past: number; future: number; undo?: string[]; redo?: string[] }) {
  const before = readState(host);
  const stacks = await host.historyStacks({ past: expected.past, future: expected.future });
  const undo = expected.undo ?? [];
  expect(undo.length).toBeLessThanOrEqual(expected.past);
  if (expected.redo) expect(expected.redo).toHaveLength(undo.length);
  for (const status of undo) { await host.command("edit.undo"); expect(host.status()).toBe(status); }
  for (let index = 0; index < undo.length; index++) {
    await host.command("edit.redo");
    if (expected.redo) expect(host.status()).toBe(expected.redo[index]);
  }
  expect(host.document()).toEqual(before.document);
  return { before, stacks };
}

/** Proves listed transient elements are absent inside the host, not elsewhere. */
export function expectQuiet(host: SessionHost, options: { absent?: string[]; readouts?: "ignore" } = {}) {
  const selectors = [...(options.readouts === "ignore" ? [] : ['[data-rotate-readout="true"]', '[data-object-resize-readout="true"]']), ...(options.absent ?? [])];
  for (const selector of selectors) expect(host.container.querySelector(selector), selector).toBeNull();
}

/** Reads identities across all pages; it does not compare positions or other objects. */
export function chemistryOf(document: ChemDraftDocument) {
  const moleculeIds = document.pages.flatMap(page => page.objects.filter(object => object.type === "molecule").map(object => object.id)).sort();
  const molecules = Object.fromEntries(moleculeIds.map(id => [id, moleculeIdentity(document, id)]));
  return { moleculeIds, molecules };
}

/** Proves the specified molecule identities and count of additions, not their placement. */
export function expectSameChemistry(actual: ChemDraftDocument, baseline: ChemDraftDocument, delta: { removed?: string[]; changed?: string[]; added?: number } = {}) {
  const current = chemistryOf(actual);
  const before = chemistryOf(baseline);
  for (const id of delta.removed ?? []) expect(current.moleculeIds).not.toContain(id);
  for (const id of before.moleculeIds) {
    if (delta.removed?.includes(id)) continue;
    expect(current.moleculeIds).toContain(id);
    if (!delta.changed?.includes(id)) expect(current.molecules[id]).toEqual(before.molecules[id]);
  }
  for (const id of delta.changed ?? []) expect(current.moleculeIds).toContain(id);
  const added = current.moleculeIds.filter(id => !before.moleculeIds.includes(id));
  expect(added).toHaveLength(delta.added ?? 0);
  return added;
}
