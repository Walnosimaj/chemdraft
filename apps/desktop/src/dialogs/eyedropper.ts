import { parseHexColorInput } from "../customColorSwatches";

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

/**
 * Capture one screen color. Resolves to a normalized #rrggbb hex, or null when
 * the user cancels (Esc) or the platform has no EyeDropper. Never throws for
 * cancellation; other errors also resolve null so the picker stays usable.
 */
export async function captureScreenColor(
  ctor: EyeDropperConstructor | null = detectEyeDropper(),
): Promise<string | null> {
  if (!ctor) return null;
  try {
    const result = await new ctor().open();
    const parsed = parseHexColorInput(result.sRGBHex);
    return parsed.ok ? parsed.hex : null;
  } catch {
    return null;
  }
}
