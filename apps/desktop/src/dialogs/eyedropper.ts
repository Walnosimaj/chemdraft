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
 * (failed: show the message). Failures are not reported as cancellations,
 * except where a platform backend cannot tell them apart (KDE's portal
 * backend reports a failed KWin reply as cancelled, wlroots surfaces Esc
 * as a neutral failure, a sub-300 ms Windows Esc reads as a failure; see
 * the manual checklist's sign-off item for the full list).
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

/**
 * One web pick at a time per webview realm. Each dialog window is its own
 * realm, so cross-dialog exclusion on Windows comes from the host-side
 * pick lock in pickScreenColor below; this flag is the same-realm guard.
 */
let webPickInFlight = false;

/** Windows path: the web EyeDropper. Esc rejects with AbortError. */
export async function pickWithWebEyeDropper(
  ctor: EyeDropperConstructor | null = detectEyeDropper(),
  signal?: AbortSignal,
  timeoutMs = 600_000,
  onSettled?: () => void | Promise<void>,
): Promise<PickColorOutcome> {
  // onSettled fires on every return path: pickScreenColor releases the
  // host lock from it, so an early return that skipped it would leak the
  // just-acquired lease (reachable when a hung open() outlives its lease
  // and the same dialog retries into the still-latched flag below). It is
  // awaited (bounded) before the outcome resolves, so the form cannot
  // unlock and re-pick into a lease whose release is still in flight; a
  // throwing/rejecting onSettled must never skip cleanup or leak.
  const settle = async (): Promise<void> => {
    let bound: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve(onSettled?.()),
        new Promise<void>(resolve => { bound = setTimeout(resolve, 2_000); }),
      ]);
    } catch {
      // Release is best-effort; the host lease expiry is the backstop.
    } finally {
      clearTimeout(bound);
    }
  };
  if (!ctor) {
    await settle();
    return { status: "failed", message: "This system has no color picker ChemDraft can use." };
  }
  if (webPickInFlight) {
    await settle();
    return { status: "failed", message: "A system color pick is already in progress." };
  }
  webPickInFlight = true;
  // Same hang guard as the native paths: the outcome times out even if
  // open() never settles, while the single-flight flag stays held until it
  // does — mirroring the native latch. Aborting dismisses the UI.
  const abort = new AbortController();
  const forwardAbort = () => abort.abort();
  signal?.addEventListener("abort", forwardAbort, { once: true });
  if (signal?.aborted) abort.abort();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<PickColorOutcome>(resolve => {
    timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
      resolve({ status: "failed", message: "The system color picker did not answer in time; finish or cancel it before picking again." });
    }, timeoutMs);
  });
  const pick = (async (): Promise<PickColorOutcome> => {
    // Monotonic clock: a wall-clock step mid-pick must not flip the
    // instant-AbortError discrimination below either way.
    const startedAt = performance.now();
    try {
      const result = await new ctor().open({ signal: abort.signal });
      return pickedOutcome(result?.sRGBHex);
    } catch (error) {
      if (timedOut && !signal?.aborted) {
        return { status: "failed", message: "The system color picker did not answer in time; finish or cancel it before picking again." };
      }
      if (error instanceof DOMException && error.name === "AbortError") {
        // WebView2 runtime 158 regressed EyeDropper: open() rejects with
        // AbortError immediately, before any picker shows (fixed in 159).
        // A genuine Esc needs the picker to present and a human to react,
        // which takes well over 300 ms; a near-instant AbortError with no
        // abort from our side is that runtime failure, not a cancel. An
        // abort we requested (dialog gone) is a cancel at any speed. The
        // worst case for a sub-300 ms human Esc is a failure message with
        // the form unchanged — the user just picks again.
        if (!signal?.aborted && performance.now() - startedAt < 300) {
          return { status: "failed", message: "The system color picker could not be opened." };
        }
        return { status: "cancelled" };
      }
      if (error instanceof DOMException && error.name === "InvalidStateError") {
        return { status: "failed", message: "A system color pick is already in progress." };
      }
      return { status: "failed", message: failureMessage(error) };
    }
  })();
  // Cleanup + bounded onSettled run when open() settles, even if the
  // timeout outcome already resolved (hung picker: flag and lease stay
  // held until it answers, mirroring the native latch).
  const settled = pick.then(async outcome => {
    webPickInFlight = false;
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
    await settle();
    return outcome;
  });
  // Race the pick itself against the timeout, not the settled wrapper:
  // a pick that answers just before the deadline must not lose its color
  // to a slow lock release. If the pick won, wait for release to land
  // before resolving; if the timeout won, return now (settled still
  // releases flag/lease when open() eventually answers).
  const outcome = await Promise.race([pick, timeout]);
  if (!timedOut) await settled;
  return outcome;
}

export type NativePickInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** macOS/Linux path: the native command returns the same outcome shape. */
export async function pickWithNativePicker(
  run: NativePickInvoke = command => invoke(command),
  // The native waits are bounded (600 s sampler/response, plus stacked
  // bounded portal stages on Linux); this longer bound covers a lost
  // IPC reply or a wedged command task, which would
  // otherwise leave the form locked (Cancel disabled, Esc swallowed)
  // with only window-chrome close as an escape. The host pick lock
  // still stops a re-pick stacking on a native picker that is live.
  timeoutMs = 720_000,
): Promise<PickColorOutcome> {
  let result: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    result = await Promise.race([
      (async () => run("pick_screen_color"))(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("The system color picker did not answer in time; finish or cancel it before picking again.")),
          timeoutMs,
        );
      }),
    ]);
  } catch (error) {
    return { status: "failed", message: failureMessage(error) };
  } finally {
    clearTimeout(timer);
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

export async function pickScreenColor(deps: PickerDeps): Promise<PickColorOutcome> {
  // An explicit null means "no web picker"; omitted/undefined detects,
  // matching pickerAvailable so the pair never disagrees.
  if (deps.platform === "windows") {
    const ctor = deps.eyeDropper === undefined ? detectEyeDropper() : deps.eyeDropper;
    if (!ctor) return pickWithWebEyeDropper(ctor, deps.signal);
    if (!(deps.nativeAvailable ?? isTauri())) {
      // Web build: no host to lock against; the per-realm guard is all
      // there is, and there is only one realm.
      return pickWithWebEyeDropper(ctor, deps.signal);
    }
    // App-wide host lock: each dialog is its own webview realm, so the
    // module flag cannot stop a second dialog stacking a picker. The
    // lock is released when open() settles — not when the timeout outcome
    // resolves — and the host lease expiry covers a webview dying first.
    const run: NativePickInvoke = deps.nativeInvoke ?? ((command, args) => invoke(command, args));
    const token = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    const release = async (): Promise<void> => {
      // Total: a synchronous throw from the invoke layer must not escape
      // into the pick's cleanup and leak the lease for its full expiry.
      // Owner-checked host-side by token, so releasing a lease that was
      // never granted (or already stolen after expiry) is a no-op.
      try {
        await run("release_color_pick_lock", { token });
      } catch {
        // Best-effort; lease expiry is the backstop.
      }
    };
    const releaseBounded = async (): Promise<void> => {
      let bound: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([release(), new Promise<void>(resolve => { bound = setTimeout(resolve, 2_000); })]);
      } finally {
        clearTimeout(bound);
      }
    };
    // Bound the acquire like every other lock round-trip (2 s, the release
    // bound): it is a local IPC call to a host mutex, so a healthy grant
    // lands in milliseconds, while an unbounded await on a hung invoke
    // would leave the form locked with Cancel disabled for good. On
    // timeout or rejection, fire the token-scoped release anyway: the
    // host may have granted the lease before the reply was lost, and the
    // owner check makes the release a no-op if it never did. However the
    // acquire settles after a timeout — a grant landing late, or a
    // rejection after the host granted but the reply was lost — the
    // release fires again on settle, so the lease cannot leak for its
    // full expiry either way.
    const acquire = (async (): Promise<void> => { await run("acquire_color_pick_lock", { token }); })();
    let acquireBound: ReturnType<typeof setTimeout> | undefined;
    const acquired = await Promise.race([
      acquire.then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, timedOut: false as const, error }),
      ),
      new Promise<{ ok: false; timedOut: true }>(resolve => {
        acquireBound = setTimeout(() => resolve({ ok: false, timedOut: true }), 2_000);
      }),
    ]);
    clearTimeout(acquireBound);
    if (!acquired.ok) {
      if (acquired.timedOut) {
        // Timed out: release again when the acquire eventually settles,
        // on either outcome (the release below may have been processed
        // before the host granted). A late rejection can still mean the
        // grant landed and only its reply was lost, so it must release
        // too — the owner check makes it a no-op if never granted, and
        // release is total, so the late rejection cannot go unhandled
        // or replace the timeout message returned below.
        void acquire.then(release, release);
      }
      await releaseBounded();
      return {
        status: "failed",
        message: acquired.timedOut
          ? "The system color picker could not start in time; try picking again."
          : failureMessage(acquired.error),
      };
    }
    // The dialog may have gone away while the acquire was in flight; do
    // not open a picker for it (a pre-aborted signal should reject, but
    // the picker must not outlive the dialog if it presents anyway).
    if (deps.signal?.aborted) {
      await releaseBounded();
      return { status: "cancelled" };
    }
    return pickWithWebEyeDropper(ctor, deps.signal, undefined, release);
  }
  if (!(deps.nativeAvailable ?? isTauri())) {
    return { status: "failed", message: "The system color picker is only available in the desktop app." };
  }
  return pickWithNativePicker(deps.nativeInvoke);
}
