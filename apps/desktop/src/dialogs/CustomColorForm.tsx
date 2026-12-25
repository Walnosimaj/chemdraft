import { useEffect, useRef, useState } from "react";
import { CMYK_APPROXIMATION_NOTE, hexToRgb, parseCmykColorInput, parseHexColorInput, parseRgbColorInput, rgbToCmyk } from "../customColorSwatches";
import { detectDialogPlatform, type CustomColorSnapshot, type DialogPlatform } from "./dialogProtocol";
import { pickScreenColor, pickerAvailable, type PickColorOutcome } from "./eyedropper";

type Mode = "Hex" | "RGB" | "CMYK";
function parseValues(mode: Mode, values: string[]) {
  return mode === "Hex" ? parseHexColorInput(values[0]) : mode === "RGB" ? parseRgbColorInput(values[0], values[1], values[2])
    : parseCmykColorInput(values[0], values[1], values[2], values[3]);
}
function valuesFor(mode: Mode, hex: string): string[] {
  const rgb = hexToRgb(hex)!;
  return mode === "Hex" ? [hex] : mode === "RGB" ? Object.values(rgb).map(String) : Object.values(rgbToCmyk(rgb.r, rgb.g, rgb.b)).map(String);
}

export function CustomColorForm({ initial, onSubmit, onCancel, onClear, onReady, busy = false, error,
  platform = detectDialogPlatform(), pickColor }: {
  initial: CustomColorSnapshot; onSubmit(hex: string): void; onCancel(): void; onClear(): void;
  onReady?(form: HTMLFormElement): void; busy?: boolean; error?: string; platform?: DialogPlatform;
  /** Injectable for tests; defaults to the platform's system picker. */
  pickColor?: () => Promise<PickColorOutcome>;
}) {
  const form = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const composing = useRef(false);
  const [mode, setMode] = useState<Mode>("Hex");
  // Synchronous mirror: same-task dispatch can launch a pick from the
  // pre-change render's closure after a mode change queued its update, so
  // the pick must read the mode the form is actually switching to.
  const modeRef = useRef<Mode>("Hex");
  const [values, setValues] = useState([initial.color ?? "#111111"]);
  // Same synchronous mirror for values: same-task edit+submit/mode-change
  // must act on the edit, not the pre-edit render's parsed closure.
  const valuesRef = useRef([initial.color ?? "#111111"]);
  const applyValues = (next: string[]) => { valuesRef.current = next; setValues(next); };
  const [picking, setPicking] = useState(false);
  // Once cancel is requested the host is closing this dialog; a pick
  // launched in that window would outlive it (native pickers don't abort).
  const [closing, setClosing] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const closingRef = useRef(false);
  const pickingRef = useRef(false);
  const requestCancel = () => {
    // Ref guards, not just disabled state: same-task dispatch can reach
    // these handlers before React flushes the disabled attributes.
    if (closingRef.current || pickingRef.current) return;
    closingRef.current = true; setClosing(true); onCancel();
  };
  // If the host reports an error instead of closing (cancel send failed),
  // the dialog is staying open: unlatch so Cancel/Eyedropper work again,
  // and put focus back on Cancel (disabling it dropped focus to <body>).
  const restoreCancelFocus = useRef(false);
  useEffect(() => {
    if (!error || !closingRef.current) return;
    closingRef.current = false; restoreCancelFocus.current = true; setClosing(false);
  }, [error]);
  // After Cancel re-enables (focusing it while disabled is a no-op).
  useEffect(() => {
    if (closing || !restoreCancelFocus.current) return;
    restoreCancelFocus.current = false;
    if (document.activeElement === document.body) cancelButton.current?.focus();
  }, [closing]);
  const pickerButton = useRef<HTMLButtonElement>(null);
  const restorePickerFocus = useRef(false);
  // Runs after the button re-enables; focusing it while still disabled is a no-op.
  useEffect(() => {
    if (picking || busy || !restorePickerFocus.current) return;
    restorePickerFocus.current = false;
    // Only reclaim focus that fell to <body> when the controls disabled;
    // never steal it from wherever the user has since put it.
    if (document.activeElement === document.body) pickerButton.current?.focus();
  }, [picking, busy]);
  const pickAbort = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; pickAbort.current?.abort(); };
  }, []);
  const [pickError, setPickError] = useState<string | null>(null);
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  // While picking every control is disabled, which drops focus to <body> —
  // outside the form — so the form's own keydown guard would never see
  // Esc/Cmd+W. Listen on the document (capture) for the pick's duration:
  // Esc belongs to the system picker, and the dialog must not close out
  // from under it.
  useEffect(() => {
    if (!picking) return;
    const guard = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const modifier = platform === "macos" ? event.metaKey : event.ctrlKey;
      if (event.key === "Escape" || modifier && event.key.toLowerCase() === "w") {
        event.preventDefault(); event.stopPropagation();
      }
    };
    document.addEventListener("keydown", guard, true);
    return () => document.removeEventListener("keydown", guard, true);
  }, [picking, platform]);
  const showPicker = pickColor !== undefined || pickerAvailable({ platform });
  const parsed = parseValues(mode, values);
  useEffect(() => { if (!busy) submitting.current = false; }, [busy, error]);
  useEffect(() => {
    if (form.current) onReady?.(form.current);
  }, [onReady, mode, error, parsed.ok ? "" : parsed.message]);
  const labels = mode === "Hex" ? ["Hex color"] : mode === "RGB" ? ["Red", "Green", "Blue"] : ["Cyan", "Magenta", "Yellow", "Black"];
  return <form ref={form} className="cd-page-size-form cd-dialog-fit cd-custom-color-form" aria-label="Custom Color" aria-busy={busy || picking}
    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
    onKeyDown={event => {
      if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
      const modifier = platform === "macos" ? event.metaKey : event.ctrlKey;
      if (event.key === "Escape" || modifier && event.key.toLowerCase() === "w") { event.preventDefault(); event.stopPropagation(); requestCancel(); }
      if (event.key === "F5" || modifier && event.key.toLowerCase() === "r") event.preventDefault();
    }} onSubmit={event => { event.preventDefault(); const current = parseValues(modeRef.current, valuesRef.current); if (!current.ok || busy || picking || pickingRef.current || closing || closingRef.current || submitting.current || composing.current) return; submitting.current = true; onSubmit(current.hex); }}>
    <div className="cd-dialog-fit-body"><h2>Custom Color {initial.swatch}, Slot {initial.slot}</h2>
      <label>Color mode<select className="native-dialog-panel-select" autoFocus value={mode} disabled={busy || picking || closing} onChange={event => {
        // Same-task dispatch can reach here before disabled flushes; a mode
        // change mid-pick would strand the picked values under wrong labels.
        if (pickingRef.current || closingRef.current || submitting.current || busy) return;
        const current = parseValues(modeRef.current, valuesRef.current);
        if (!current.ok) return;
        const next = event.target.value as Mode; modeRef.current = next; setMode(next); applyValues(valuesFor(next, current.hex));
        setPickNotice(null); setPickError(null);
      }}>{(["Hex", "RGB", "CMYK"] as const).map(value => <option key={value}>{value}</option>)}</select></label>
      <div className="cd-page-size-fields">{labels.map((label, index) => <label key={label}>{label}<input type="text" inputMode={mode === "Hex" ? "text" : "decimal"}
        value={values[index]} disabled={busy || picking || closing} aria-invalid={!parsed.ok} aria-describedby="custom-color-error" onChange={event => {
          if (pickingRef.current || closingRef.current || submitting.current || busy) return;
          // Stale input from before a same-task mode change: its index
          // belongs to the old mode's labels, so the edit must not land
          // in the new mode's array.
          if (modeRef.current !== mode) return;
          applyValues(valuesRef.current.map((value, i) => i === index ? event.target.value : value));
          setPickNotice(null); setPickError(null);
        }} /></label>)}</div>
      <div className="custom-color-preview" role="img" aria-label={`Color preview: ${parsed.ok ? parsed.hex : "invalid color"}`}
        style={{ backgroundColor: parsed.ok ? parsed.hex : "transparent" }} />
      {showPicker && <button ref={pickerButton} type="button" disabled={busy || picking || closing} aria-busy={picking} onClick={() => {
        if (busy || pickingRef.current || closing || closingRef.current || submitting.current) return;
        pickingRef.current = true; setPicking(true); setPickError(null); setPickNotice("Picking a color…");
        const modeAtPick = modeRef.current;
        const abort = new AbortController();
        pickAbort.current = abort;
        // Promise.resolve().then(...) so even a synchronous throw from the
        // picker becomes a shown failure instead of a permanently locked form.
        void Promise.resolve()
          .then(() => (pickColor ?? (() => pickScreenColor({ platform, signal: abort.signal })))())
          .catch((): PickColorOutcome => ({ status: "failed", message: "The system color picker could not be opened." }))
          .then(outcome => {
            pickingRef.current = false;
            if (pickAbort.current === abort) pickAbort.current = null;
            if (!mounted.current) return;
            setPicking(false);
            // A pick goes straight into the form; Esc (cancelled) leaves it
            // untouched; a failure is shown as one (protocol exceptions
            // where a backend cannot distinguish them are listed in the
            // manual checklist's sign-off item).
            if (outcome.status === "picked") {
              applyValues(valuesFor(modeAtPick, outcome.hex));
              setPickNotice(`Picked ${outcome.hex}.`);
            } else if (outcome.status === "cancelled") setPickNotice("Picking cancelled.");
            else { setPickNotice(null); setPickError(outcome.message); }
            // Disabling the button dropped focus to <body>; restore it once
            // re-enabled so keyboard flow (Esc, Tab) works without a click.
            restorePickerFocus.current = true;
          });
      }}>{picking ? "Picking…" : "Eyedropper"}</button>}
      {/* Always mounted (where a picker exists) so live-region announcements register. */}
      {showPicker && <p role="status">{pickNotice ?? ""}</p>}
      {pickError !== null && <p role="alert">{pickError}</p>}
      {mode === "CMYK" && <p>{CMYK_APPROXIMATION_NOTE}</p>}
      <p id="custom-color-error" role="status">{error ?? (!parsed.ok ? parsed.message : "")}</p>
    </div><div className="cd-page-size-buttons cd-dialog-fit-footer">
      {initial.color !== null && <button type="button" disabled={busy || picking || closing} onClick={() => { if (busy || submitting.current || pickingRef.current || closing || closingRef.current) return; submitting.current = true; onClear(); }}>Clear</button>}
      <button ref={cancelButton} type="button" disabled={picking || closing} onClick={requestCancel}>Cancel</button><button type="submit" disabled={!parsed.ok || busy || picking || closing}>OK</button>
    </div>
  </form>;
}
