import { useEffect, useRef } from "react";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { createBondStereoActions, createFlippedBondStereoAction, moleculeBondStereoCommandId } from "./commands";
import { nativeBondStereoAvailability, nativeBondStereoFlipDisabledReason } from "./documentWorkflow";
import { listenCurrentWindowEvent } from "./window-manager/tauriEvents";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { detectDesktopShortcutPlatform } from "./keyboardShortcuts";
import {
  closeToolsetPopoverWindow, cssToNativeLogicalFactor, currentPaletteWindowSize, currentWindowLogicalPosition,
  linuxDocumentContentScale, listenForBondStereoPopoverActions,
  listenForToolsetPopoverContentRequests, listenForToolsetPopoverDismiss, openToolsetPopoverWindow,
  sendBondStereoPopoverAction, sendToolsetFlyoutKey, setToolsetPopoverContent, newToolsetPopoverOpening, compareToolsetPopoverOpenings,
  type ToolsetPopoverAnchor, type ToolsetPopoverContent
} from "./window-manager";

export const BOND_STEREO_POPOVER_ID = "core.bondStereo";
export type BondStereoBadgeRequest = { objectId: string; bondId: string; rect: Pick<DOMRect, "left" | "bottom"> & Partial<Pick<DOMRect, "top">>; keyboard: boolean };
type Target = { objectId: string; bondId: string };
type Reader = Parameters<typeof nativeBondStereoAvailability>[2];
type Session = { id: string; openedAt: number; document: ChemDraftDocument; target: Target; content: ToolsetPopoverContent; anchor?: ToolsetPopoverAnchor };

/** The document owns the snapshot and command authority; the native window receives UI data only. */
export function useBondStereoPopover(options: {
  document: ChemDraftDocument; targets: readonly Target[]; reader: Reader;
  select(target: Target): void; invoke(commandId: string): void | Promise<void>; focusCanvas(): void;
}, platform: ShortcutPlatform = detectDesktopShortcutPlatform()) {
  const latest = useRef(options);
  latest.current = options;
  const session = useRef<Session | undefined>(undefined);
  const serial = useRef(0);
  // Serialize native creation/closure so a cancelled cold open cannot hide or move
  // a newer session after its snapshot has already been delivered.
  const nativeWork = useRef(Promise.resolve());
  const enqueue = (work: () => Promise<void>, failed?: () => void) => {
    nativeWork.current = nativeWork.current.then(work).catch(() => failed?.());
  };
  const close = () => {
    if (!session.current) return;
    const id = session.current.id;
    const openedAt = session.current.openedAt;
    const generation = session.current.content.generation;
    session.current = undefined;
    void sendBondStereoPopoverAction({ sessionId: id, action: "close" }).catch(() => undefined);
    enqueue(() => closeToolsetPopoverWindow(BOND_STEREO_POPOVER_ID, openedAt, generation));
    latest.current.focusCanvas();
  };
  const push = async (opened: Session) => {
    if (session.current !== opened || !opened.anchor) return;
    await setToolsetPopoverContent(BOND_STEREO_POPOVER_ID, opened.content, opened.anchor);
  };

  useEffect(() => {
    let disposed = false;
    const cleanups: (() => void)[] = [];
    const subscribe = (promise: Promise<() => void>) => { void promise.then(cleanup => disposed ? cleanup() : cleanups.push(cleanup)).catch(() => undefined); };
    subscribe(listenForToolsetPopoverContentRequests(id => {
      if (id === BOND_STEREO_POPOVER_ID && session.current) void push(session.current);
    }));
    subscribe(listenForToolsetPopoverDismiss(payload => {
      if (payload?.openings && (!session.current || !payload.openings.some(opening => opening.toolsetId === BOND_STEREO_POPOVER_ID &&
        compareToolsetPopoverOpenings(opening, session.current!.content) === 0))) return;
      // The opening press broadcasts before click, but its IPC may arrive after
      // this session opens. Only a press at or after this open may dismiss it.
      if (session.current && payload?.requestedAt !== undefined && payload.requestedAt < session.current.openedAt) return;
      close();
    }));
    for (const event of ["tauri://move", "tauri://resize", "tauri://scale-change"]) {
      subscribe(listenCurrentWindowEvent(event, close));
    }
    subscribe(listenForBondStereoPopoverActions(payload => {
      const opened = session.current;
      if (!opened || payload.sessionId !== opened.id) return;
      if (payload.action === "geometry" || payload.action === "flipped") {
        const current = latest.current;
        if (current.document !== opened.document || current.targets.length !== 1 ||
          current.targets[0].objectId !== opened.target.objectId || current.targets[0].bondId !== opened.target.bondId) {
          close(); return;
        }
        const commandId = moleculeBondStereoCommandId(payload.action);
        // Clear authority synchronously, before invocation: double clicks cannot write twice.
        close();
        void latest.current.invoke(commandId);
      } else if (payload.action === "keep" || payload.action === "close") close();
    }));
    const pointerAway = () => close();
    const activationKeys = new Set<string>();
    const keyDown = (event: KeyboardEvent) => {
      if (platform !== "windows") {
        if (event.key === "Escape" && session.current) { event.preventDefault(); event.stopPropagation(); close(); }
        return;
      }
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      if (event.repeat && activationKeys.has(event.key)) {
        event.preventDefault(); event.stopImmediatePropagation(); return;
      }
      const opened = session.current;
      if (!opened) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
      const navigation = ["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key);
      const activate = event.key === "Enter" || event.key === " ";
      if (!navigation && !activate) return;
      // The document keeps the keyboard. Highlight and choose through the same
      // flyout transport as ordinary tool menus, without focusing the WebView2.
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.ctrlKey || event.metaKey || event.altKey || (event.shiftKey && event.key !== "Tab")) return;
      if (activate) activationKeys.add(event.key);
      void sendToolsetFlyoutKey({ toolsetId: BOND_STEREO_POPOVER_ID, flyoutId: BOND_STEREO_POPOVER_ID,
        openedAt: opened.openedAt, generation: opened.content.generation,
        sessionId: opened.id, key: event.key, shiftKey: event.shiftKey }).catch(() => undefined);
    };
    const keyUp = (event: KeyboardEvent) => {
      // Suppress a repeated Enter/Space and its native keyup click even if the
      // chosen action has already closed the session.
      if (!activationKeys.delete(event.key)) return;
      event.preventDefault(); event.stopImmediatePropagation();
    };
    window.addEventListener("pointerdown", pointerAway, true);
    window.addEventListener("keydown", keyDown, true);
    window.addEventListener("keyup", keyUp, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    // Pan and zoom update the page stage's viewport CSS variables without necessarily scrolling.
    const stage = globalThis.document.querySelector(".page-stage");
    const observer = stage ? new MutationObserver(() => close()) : undefined;
    if (stage) observer?.observe(stage, { attributes: true, attributeFilter: ["style"] });
    return () => { disposed = true; cleanups.forEach(cleanup => cleanup());
      const openedAt = session.current?.openedAt;
      const generation = session.current?.content.generation;
      session.current = undefined;
      observer?.disconnect();
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("pointerdown", pointerAway, true);
      window.removeEventListener("keydown", keyDown, true);
      window.removeEventListener("keyup", keyUp, true);
      enqueue(() => closeToolsetPopoverWindow(BOND_STEREO_POPOVER_ID, openedAt, generation)); };
  }, [platform]);

  useEffect(() => {
    const opened = session.current;
    if (opened && (opened.document !== options.document || options.targets.length !== 1 ||
      options.targets[0].objectId !== opened.target.objectId || options.targets[0].bondId !== opened.target.bondId)) close();
  }, [options.document, options.targets]);

  return (request: BondStereoBadgeRequest) => {
    const pageRatio = window.devicePixelRatio;
    const { openedAt, generation } = newToolsetPopoverOpening();
    close();
    const { document, reader } = latest.current;
    const target = { objectId: request.objectId, bondId: request.bondId };
    const molecule = document.pages.flatMap(page => page.objects).find(object => object.id === target.objectId);
    if (molecule?.type !== "molecule" || !molecule.bonds.some(bond => bond.id === target.bondId && bond.stereo === "either")) return;
    const state = nativeBondStereoAvailability(document, [target], reader);
    latest.current.select(target);
    const actions = [createBondStereoActions(state)[1], createFlippedBondStereoAction(state,
      nativeBondStereoFlipDisabledReason(document, [target], reader))];
    const id = `bond-stereo-${Date.now()}-${++serial.current}`;
    const opened: Session = { id, openedAt, document, target, content: { kind: "flyout", openedAt, generation, flyout: {
      id, flyoutId: BOND_STEREO_POPOVER_ID, title: "E/Z not specified", variant: "bondStereo", keyboardOpen: request.keyboard,
      commands: actions.map(action => ({ id: action.id, title: action.title, enabled: action.enabled !== false,
        active: false, disabledReason: action.disabledReason }))
    } } };
    session.current = opened;
    enqueue(async () => {
      if (session.current !== opened) return;
      // Linux: the document's native inner width, read alongside its position, for the scale its page
      // is drawn at (linuxDocumentContentScale). Nothing more is read on macOS and Windows.
      const innerSize = platform === "linux" ? currentPaletteWindowSize().catch(() => undefined) : undefined;
      const position = await currentWindowLogicalPosition("inner", { includeScale: true });
      const physical = await innerSize;
      if (session.current !== opened) return;
      if (!position) { close(); return; }
      // Linux at a fractional KDE scale (GTK's scale 1, WebKitGTK drawing 1.25-2x): the badge's CSS
      // offsets are that many logical px each, and the E/Z menu sizes and places itself with the same
      // scale, which rides along with its anchor, as a palette's flyout's does.
      const linuxContentScale = linuxDocumentContentScale(platform, physical?.width, window.innerWidth, position.scale);
      const factor = linuxContentScale
        ?? (position.scale === undefined ? 1 : cssToNativeLogicalFactor(platform, pageRatio, position.scale));
      // Below the badge, or above it (bottom edge at `flipY`) when that keeps it inside the work area.
      opened.anchor = { x: position.x + request.rect.left * factor, y: position.y + (request.rect.bottom + 4) * factor,
        ...(typeof request.rect.top === "number" && Number.isFinite(request.rect.top)
          ? { flipY: position.y + (request.rect.top - 4) * factor } : {}),
        ...(linuxContentScale === undefined ? {} : { linuxContentScale }) };
      await openToolsetPopoverWindow(BOND_STEREO_POPOVER_ID, "flyout", opened.anchor.x, opened.anchor.y,
        request.keyboard && platform !== "windows" ? "focus" : "preserve");
      if (session.current !== opened) return;
      await push(opened);
    }, () => { if (session.current === opened) close(); });
  };
}
