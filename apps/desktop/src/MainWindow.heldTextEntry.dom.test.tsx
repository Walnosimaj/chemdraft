// @vitest-environment jsdom
// Typing into a real text field while a gesture is held (owner decision 2, 2026-12-04; round 3 check), mounted,
// on macOS and Windows (passed in as the shortcutPlatform prop). The held-gesture refusal of a typed key is
// for keys that would reach the drawing: a key typed into a text field (a dialog's input, a plugin's prompt
// box or panel field, a text area, an editable text box) belongs to that field and is never refused, and the
// held press goes on to land exactly as one Undo step. The control: the same key with focus on the page is
// refused.
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { readState, withSessionHost } from "./testSupport/sessionAssertions";
import { HELD_GESTURE_UNDO_STATUS, sessionDriver, type SessionGesture, type SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows"] as const;
const DRIVER = "placement-bond-on-page";

let added: HTMLElement[] = [];
afterEach(() => {
  added.forEach(element => element.remove());
  added = [];
});

type FieldKind = "input" | "textarea" | "contenteditable" | "dialog input";

/** A text field outside the canvas, as a plugin panel, prompt box or dialog would put one. */
function field(host: SessionHost, kind: FieldKind): HTMLElement {
  let element: HTMLElement;
  if (kind === "dialog input") {
    const dialog = window.document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const input = window.document.createElement("input");
    input.type = "text";
    dialog.append(input);
    host.container.append(dialog);
    added.push(dialog);
    return input;
  }
  if (kind === "contenteditable") {
    element = window.document.createElement("div");
    element.setAttribute("contenteditable", "true");
    Object.defineProperty(element, "isContentEditable", { value: true });
  } else {
    element = window.document.createElement(kind);
    if (element instanceof HTMLInputElement) element.type = "text";
  }
  host.container.append(element);
  added.push(element);
  return element;
}

/** Keydown of `key` at `target`; whether anything cancelled it (a refused key is prevented). */
async function type(target: EventTarget, key: string, code: string): Promise<boolean> {
  const event = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
  await act(async () => { target.dispatchEvent(event); });
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true })); });
  return event.defaultPrevented;
}

async function holdBond(host: SessionHost): Promise<{ gesture: SessionGesture; held: ChemDraftDocument }> {
  const gesture = await sessionDriver(DRIVER).begin(host);
  return { gesture, held: host.document() };
}

describe.each(PLATFORMS)("typing into a text field during a held press on %s", platform => {
  const mount = (run: (host: SessionHost, doc0: ChemDraftDocument) => Promise<void>) => {
    const driver = sessionDriver(DRIVER);
    return withSessionHost({ document: driver.document(), platform, tool: driver.tool }, async host => run(host, host.document()));
  };

  it.each<FieldKind>(["input", "textarea", "contenteditable", "dialog input"])("a key typed into a %s is not refused", kind =>
    mount(async (host, doc0) => {
      const { gesture, held } = await holdBond(host);
      const statusBefore = host.status();
      expect(statusBefore).not.toBe(HELD_GESTURE_UNDO_STATUS);
      const target = field(host, kind);
      target.focus();
      for (const [key, code] of [["n", "KeyN"], ["t", "KeyT"], ["2", "Digit2"], [" ", "Space"]] as const) {
        expect(await type(target, key, code), `${kind} ${key}`).toBe(false);
        const state = readState(host);
        expect(state.status, `${kind} ${key}`).not.toBe(HELD_GESTURE_UNDO_STATUS);
        expect(state.document, `${kind} ${key}`).toBe(held);
        expect(state.canUndo, `${kind} ${key}`).toBe(false);
      }
      expect(host.captures.owner(gesture.pointerId)).toBeDefined();
      // The control: the same key with focus back on the page is refused.
      target.blur();
      expect(await type(window.document.body, "n", "KeyN")).toBe(true);
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
      expect(host.document()).toBe(held);
      await gesture.release();
      sessionDriver(DRIVER).checkRelease(host, doc0, gesture);
      await host.command("edit.undo");
      expect(host.document()).toEqual(doc0);
      expect(host.canUndo()).toBe(false);
    }));
});
