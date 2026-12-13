import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";

export const FILE_DIALOG_ALREADY_OPEN_STATUS = "A file dialog is already open";

let pending = false;
let refusalListener: ((status: string) => void) | undefined;

/**
 * True while a native file panel (Save, Save As, Export, Open, Import, plugin and image pickers) is
 * pending in this document window. Every panel passes through `withOneFileDialog`, so this is the one
 * place it is set and cleared.
 *
 * macOS routes Edit ▸ Select All / Undo / Redo as app-menu commands, and the menu's key equivalent
 * still fires while an NSSavePanel or NSOpenPanel is up: ⌘A reached the canvas and selected the whole
 * drawing instead of the file name in the panel. The document side therefore ignores those three
 * commands for as long as a panel is pending (see `editHistoryRouting.ts`). Windows has no such
 * routing (Ctrl+A in its dialog reaches the dialog's own field), so it is never affected.
 */
export function isNativeFilePanelPending(): boolean {
  return pending;
}

/** True when the panel, not the drawing, owns ⌘A / ⌘Z / ⇧⌘Z: macOS only, and only while a panel is pending. */
export function nativeFilePanelOwnsEditCommands(platform: ShortcutPlatform): boolean {
  return platform === "macos" && pending;
}

/** The document window shows a refused request on its status line. Returns the unsubscribe. */
export function onFileDialogRefused(listener: (status: string) => void): () => void {
  refusalListener = listener;
  return () => { if (refusalListener === listener) refusalListener = undefined; };
}

/**
 * Each native file panel holds a Rust worker until answered, and a Linux chooser can sit hidden
 * behind the window, so while one is pending a second request opens nothing: it reports
 * FILE_DIALOG_ALREADY_OPEN_STATUS and resolves `cancelled`. Released however the first one ends.
 */
export async function withOneFileDialog<T>(operation: () => Promise<T>, cancelled: T): Promise<T> {
  if (pending) {
    refusalListener?.(FILE_DIALOG_ALREADY_OPEN_STATUS);
    return cancelled;
  }
  pending = true;
  try {
    return await operation();
  } finally {
    pending = false;
  }
}
