import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";

/**
 * Whether a native file panel (Save, Save As, Export, Open) is pending in this document window.
 *
 * macOS routes Edit ▸ Select All / Undo / Redo as app-menu commands, and the menu's key equivalent
 * still fires while an NSSavePanel or NSOpenPanel is up: ⌘A reached the canvas and selected the whole
 * drawing instead of the file name in the panel. The document side therefore ignores those three
 * commands for as long as a panel it opened is pending (see `editHistoryRouting.ts`). Windows has no
 * such routing (Ctrl+A in its dialog reaches the dialog's own field), so it is never affected.
 */
let pendingPanels = 0;

export function isNativeFilePanelPending(): boolean {
  return pendingPanels > 0;
}

/** True when the panel, not the drawing, owns ⌘A / ⌘Z / ⇧⌘Z: macOS only, and only while a panel is pending. */
export function nativeFilePanelOwnsEditCommands(platform: ShortcutPlatform): boolean {
  return platform === "macos" && pendingPanels > 0;
}

/** Marks a native file panel pending around `operation`, cleared however it ends. */
export async function withNativeFilePanelPending<T>(operation: () => Promise<T>): Promise<T> {
  pendingPanels += 1;
  try {
    return await operation();
  } finally {
    pendingPanels -= 1;
  }
}
