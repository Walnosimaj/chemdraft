/**
 * Return in a palette's single-line value field commits (the field's React handler, which runs
 * first and prevents the default) and then ends the edit, handing the keyboard back to the
 * document window (C-00 8c, J10c palette-hex-field-keeps-keyboard).
 *
 * Fields opt in with `data-palette-return-releases`; inspector number fields carrying
 * `data-palette-number-draft` are recognised too. Moving focus from the field to the shell is a
 * focus change with a destination, so the palette input-focus lease finishes synchronously and
 * asks native code to hand the keyboard back to the document window, on macOS, Windows and Linux
 * alike. A plain blur would wait for the settled-blur check, and a one-key tool shortcut already
 * queued behind Return would find the lease still pending and be dropped. Then leave the shell
 * too, as a settled blur does.
 *
 * Install after the shell's input-focus lease, so the lease's own key handler runs first.
 * Escape and IME composition never release here: Escape keeps the lease's cancel path, and
 * Return during composition confirms the composition instead.
 */
export const PALETTE_RETURN_RELEASES_ATTRIBUTE = "data-palette-return-releases";

export function releasesOnReturn(target: EventTarget | null): target is HTMLInputElement {
  return target instanceof HTMLInputElement && (target.hasAttribute(PALETTE_RETURN_RELEASES_ATTRIBUTE) ||
    (target.type === "number" && target.hasAttribute("data-palette-number-draft")));
}

export function installPaletteReturnRelease(shell: HTMLElement): () => void {
  const release = (event: KeyboardEvent) => {
    const target = event.target;
    if (event.key !== "Enter" || event.isComposing || !event.defaultPrevented ||
      !releasesOnReturn(target) || !shell.contains(target) || document.activeElement !== target) return;
    shell.focus({ preventScroll: true });
    if (document.activeElement === shell) shell.blur();
    else target.blur();
  };
  window.addEventListener("keydown", release);
  return () => window.removeEventListener("keydown", release);
}
