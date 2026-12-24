import { invoke, isTauri } from "@tauri-apps/api/core";
import { parseHexColorInput } from "../customColorSwatches";
import type { DialogPlatform } from "./dialogProtocol";

/**
 * Screen color picking, one system picker per platform (maintainer direction,
 * PR #677): macOS uses NSColorSampler and Linux the desktop portal's PickColor,
 * both behind the native `pick_screen_color` command — neither needs a screen
 * recording permission. Windows keeps the web EyeDropper API, which WebView2
 * provides. No platform captures the screen itself.
 *
 * Every path resolves to the same outcome shape so the form can tell a pick
 * from an Esc (cancelled: leave the form unchanged) and from a real failure
 * (failed: show the message). Failures never masquerade as cancellations.
 */
export type PickColorOutcome =
  | { status: "picked"; hex: string }
  | { status: "cancelled" }
  | { status: "failed"; message: string };

/** Same platform union the dialog host detects; one definition, no drift. */
export type PickerPlatform = DialogPlatform;

/** Minimal shape of the web EyeDropper API (Chromium/WebView2 only today). */
export interface EyeDropperLike {
  open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }>;
}
export type EyeDropperConstructor = new () => EyeDropperLike;

export function detectEyeDropper(
  scope: { EyeDropper?: EyeDropperConstructor } = globalThis as { EyeDropper?: EyeDropperConstructor },
): EyeDropperConstructor | null {
  return typeof scope.EyeDropper === "function" ? scope.EyeDropper : null;
}

function pickedOutcome(rawHex: unknown): PickColorOutcome {
  if (typeof rawHex !== "string") {
    return { status: "failed", message: "The color picker returned no color." };
  }
  const parsed = parseHexColorInput(rawHex);
  return parsed.ok
    ? { status: "picked", hex: parsed.hex }
    : { status: "failed", message: `The color picker returned an unusable color (${rawHex}).` };
}

function failureMessage(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "The system color picker could not be opened.";
}

/** Windows path: the web EyeDropper. Esc rejects with AbortError. */
export async function pickWithWebEyeDropper(
  ctor: EyeDropperConstructor | null = detectEyeDropper(),
  signal?: AbortSignal,
): Promise<PickColorOutcome> {
  if (!ctor) {
    return { status: "failed", message: "This system has no color picker ChemDraft can use." };
  }
  try {
    const result = await new ctor().open(signal ? { signal } : undefined);
    return pickedOutcome(result?.sRGBHex);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return { status: "cancelled" };
    return { status: "failed", message: failureMessage(error) };
  }
}

export type NativePickInvoke = (command: string) => Promise<unknown>;

/** macOS/Linux path: the native command returns the same outcome shape. */
export async function pickWithNativePicker(
  run: NativePickInvoke = command => invoke(command),
): Promise<PickColorOutcome> {
  let result: unknown;
  try {
    result = await run("pick_screen_color");
  } catch (error) {
    return { status: "failed", message: failureMessage(error) };
  }
  if (result && typeof result === "object") {
    const { status, hex } = result as { status?: unknown; hex?: unknown };
    if (status === "cancelled") return { status: "cancelled" };
    if (status === "picked") return pickedOutcome(hex);
  }
  return { status: "failed", message: "The system color picker returned an unexpected result." };
}

export interface PickerDeps {
  platform: PickerPlatform;
  /** Web EyeDropper constructor, when the webview provides one. */
  eyeDropper?: EyeDropperConstructor | null;
  /** Whether the native command is reachable (running inside Tauri). */
  nativeAvailable?: boolean;
  nativeInvoke?: NativePickInvoke;
  /** Aborts the web EyeDropper if the dialog goes away mid-pick. */
  signal?: AbortSignal;
}

/** Whether a picker exists on this platform at all (drives button visibility). */
export function pickerAvailable({ platform, eyeDropper = detectEyeDropper(), nativeAvailable = isTauri() }: PickerDeps): boolean {
  return platform === "windows" ? eyeDropper !== null : nativeAvailable;
}

export function pickScreenColor(deps: PickerDeps): Promise<PickColorOutcome> {
  // An explicit null means "no web picker"; omitted/undefined detects,
  // matching pickerAvailable so the pair never disagrees.
  if (deps.platform === "windows") {
    return pickWithWebEyeDropper(deps.eyeDropper === undefined ? detectEyeDropper() : deps.eyeDropper, deps.signal);
  }
  if (!(deps.nativeAvailable ?? isTauri())) {
    return Promise.resolve({ status: "failed", message: "The system color picker is only available in the desktop app." });
  }
  return pickWithNativePicker(deps.nativeInvoke);
}
