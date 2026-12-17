import {
  isToolsetPopoverVisible, listenForAcceptedToolsetPopoverContent, listenForPalettePointerLeave, listenForToolsetFlyoutClosed,
  listenForToolsetPopoverClosed, listenForToolsetPopoverContent, listenForToolsetPopoverDismiss, listenForToolsetPopoverNativeClose
} from "./index";
import {
  acceptFlyoutOpening, closeFlyoutMenu, closeFlyoutOpening, currentFlyoutOpening, dismissFlyoutOpenings,
  matchesToolsetPopoverOpening, newFlyoutOpeningState, type AcceptedToolsetPopoverOpening
} from "./flyoutOpeningRule";

/**
 * Which native flyout of one toolbar window is open, so a press on the flyout's own button can close
 * it (a toggle) instead of arming a new long-press. The palette learns it from the same broadcasts
 * the flyout keyboard router follows: the content push opens a flyout; a dismissal, a close notice or
 * a chosen command closes it.
 *
 * Broadcasts alone are not enough: the OS can close or hide the popover window without any of them
 * (a native close, hidesOnDeactivate), and a cold open while utility windows are suspended announces
 * content for a window that was never built. So, like the Escape router (popoverEscape.ts), the watcher
 * attaches to the popover's native close events, and it reports a flyout as open only while the OS has
 * confirmed that its window is visible. Every doubt (a failed read, a read still in flight, or this
 * window having been left since the last read) reports it closed, so the press on its button behaves
 * normally rather than being swallowed.
 *
 * App deactivation hides the popover with no event (hidesOnDeactivate), and this toolbar window is
 * never focused by a mouse press (a non-activating panel on macOS, a no-activate window on Windows),
 * so its focus events cannot announce that. What can: the pointer leaving this window (the native
 * leave of the macOS pointer poll and Linux, or a mouse pointerout to nowhere on Windows), the window
 * hiding, or its keyboard focus going. Each marks the window as left, and nothing reads open until the
 * pointer is back: a mouse hovering over this window again (on macOS the hover PaletteWindow
 * synthesizes), or a touch or pen contact that has just ended in it. Neither of those arrives in the
 * instant before a press: a tap's or an unhovered click's own pointerover precedes its pointerdown,
 * which is why a pointerover with a contact, or from touch or pen, never triggers a read.
 *
 * A press is judged before its own dismissal arrives: the palette's click-away dismissal of that same
 * press travels through native IPC and lands later, so the flyout still reads as open here.
 */
export interface OpenToolbarFlyouts {
  /** The open opening of this toolbar's popover, when it shows the flyout `flyoutId` and the OS last
   *  reported it visible. Undefined when in doubt. */
  openFlyout(flyoutId: string): AcceptedToolsetPopoverOpening | undefined;
  /** Forget `opening` at once: its owner is closing it. */
  forget(opening: AcceptedToolsetPopoverOpening): void;
  dispose(): void;
}

interface Tracked {
  opening: AcceptedToolsetPopoverOpening;
  /** Resolves once the native close events are attached; visibility is read only after that. */
  ready: Promise<void>;
  stop?: () => void;
  /** The OS reported the popover window visible, and nothing since has put that in doubt. */
  visible: boolean;
  /** Bumped by every doubt, so an older visibility reply cannot confirm the opening. */
  revision: number;
}

export function watchOpenToolbarFlyouts(toolsetId: string): OpenToolbarFlyouts {
  let openings = newFlyoutOpeningState();
  let tracked: Tracked | undefined;
  let disposed = false;
  const cleanups: (() => void)[] = [];
  const subscribe = (promise: Promise<() => void>) => {
    void promise.then(stop => disposed ? stop() : cleanups.push(stop)).catch(() => undefined);
  };
  const untrack = () => {
    const entry = tracked;
    tracked = undefined;
    if (entry) {
      entry.revision++;
      entry.stop?.();
    }
  };
  const retire = (entry: Tracked) => {
    if (tracked === entry) update(closeFlyoutOpening(openings, entry.opening));
  };
  // Follow the current opening with native close events, attached before any visibility read.
  const sync = () => {
    const opening = currentFlyoutOpening(openings, toolsetId);
    if (tracked && opening && matchesToolsetPopoverOpening(tracked.opening, opening)) return;
    untrack();
    if (!opening) return;
    const entry: Tracked = { opening, ready: Promise.resolve(), visible: false, revision: 0 };
    tracked = entry;
    entry.ready = listenForToolsetPopoverNativeClose(toolsetId, () => retire(entry)).then(stop => {
      if (disposed || tracked !== entry) stop();
      else entry.stop = stop;
    }).catch(() => retire(entry));
  };
  function update(next: typeof openings) {
    if (disposed) return;
    openings = next;
    sync();
  }
  /** This window was left since the last read (see above); no flyout reads open until it is back. */
  let away = false;
  // Ask the OS whether the popover window is on screen. Until it answers, the flyout reads closed.
  const verify = () => {
    const entry = tracked;
    if (!entry) return;
    entry.visible = false;
    const revision = ++entry.revision;
    const current = () => !disposed && tracked === entry && entry.revision === revision;
    void entry.ready
      .then(() => current() ? isToolsetPopoverVisible(toolsetId) : false)
      .catch(() => false)
      .then(visible => { if (current()) entry.visible = visible; });
  };
  const left = () => {
    away = true;
    if (tracked) {
      tracked.visible = false;
      tracked.revision++;
    }
  };
  const back = () => {
    away = false;
    verify();
  };
  const pointerOver = (event: PointerEvent) => {
    if (away && event.pointerType === "mouse" && event.buttons === 0) back();
  };
  const pointerOut = (event: PointerEvent) => {
    // A relatedTarget means the pointer is still in this window.
    if (event.relatedTarget) return;
    if (event.pointerType === "mouse") left();
    else back();
  };
  const hidden = () => {
    if (document.visibilityState === "hidden") left();
  };

  subscribe(listenForToolsetPopoverContent(payload => {
    // Only stamped flyout openings can be matched against later dismissals and close notices.
    if (payload.toolsetId !== toolsetId || payload.openedAt === undefined) return;
    const flyoutId = payload.kind === "flyout" && payload.flyout.variant !== "bondStereo" ? payload.flyout.flyoutId : undefined;
    update(acceptFlyoutOpening(openings, { toolsetId, openedAt: payload.openedAt, generation: payload.generation, flyoutId }));
  }));
  // The popover accepts its content only once it has revealed it: that is when visibility can be read.
  subscribe(listenForAcceptedToolsetPopoverContent(opening => {
    if (opening.toolsetId !== toolsetId) return;
    update(acceptFlyoutOpening(openings, opening));
    if (tracked && matchesToolsetPopoverOpening(tracked.opening, opening)) verify();
  }));
  subscribe(listenForToolsetPopoverDismiss(payload => update(dismissFlyoutOpenings(openings, payload))));
  subscribe(listenForToolsetPopoverClosed(payload => {
    if (payload.toolsetId === toolsetId) update(closeFlyoutOpening(openings, payload));
  }));
  subscribe(listenForToolsetFlyoutClosed(payload => {
    if (payload.toolsetId === toolsetId) update(closeFlyoutMenu(openings, payload));
  }));
  subscribe(listenForPalettePointerLeave(toolsetId, left));
  window.addEventListener("blur", left);
  document.addEventListener("visibilitychange", hidden);
  document.addEventListener("pointerover", pointerOver, true);
  document.addEventListener("pointerout", pointerOut, true);
  return {
    openFlyout(flyoutId) {
      const opening = currentFlyoutOpening(openings, toolsetId);
      return !away && opening?.flyoutId === flyoutId && tracked?.visible && matchesToolsetPopoverOpening(tracked.opening, opening)
        ? opening
        : undefined;
    },
    forget(opening) {
      update(closeFlyoutOpening(openings, opening));
    },
    dispose() {
      disposed = true;
      untrack();
      cleanups.splice(0).forEach(stop => stop());
      window.removeEventListener("blur", left);
      document.removeEventListener("visibilitychange", hidden);
      document.removeEventListener("pointerover", pointerOver, true);
      document.removeEventListener("pointerout", pointerOut, true);
    }
  };
}
