import { describe, expect, it, vi } from "vitest";
import { detectEyeDropper, pickScreenColor, pickWithNativePicker, pickWithWebEyeDropper, pickerAvailable } from "./eyedropper";
import { detectDialogPlatform } from "./dialogProtocol";

describe("eyedropper", () => {
  it("detects absence gracefully", () => {
    expect(detectEyeDropper({})).toBeNull();
  });

  it("web picker: normalizes a picked color", async () => {
    class Fake { async open() { return { sRGBHex: "#A1B2C3" }; } }
    await expect(pickWithWebEyeDropper(Fake)).resolves.toEqual({ status: "picked", hex: "#a1b2c3" });
  });

  it("web picker: AbortError timing discriminates Esc from instant rejection", async () => {
    // WebView2 runtime 158 rejects open() with AbortError immediately,
    // before any picker shows; that must not masquerade as an Esc. A human
    // Esc lands after the picker presents. Mock the monotonic clock so the
    // 300 ms boundary is pinned exactly, with no real-clock flakiness.
    class Fake { async open(): Promise<{ sRGBHex: string }> { throw new DOMException("cancel", "AbortError"); } }
    const now = vi.spyOn(performance, "now");
    try {
      now.mockReturnValueOnce(1_000).mockReturnValueOnce(1_299);
      const instant = await pickWithWebEyeDropper(Fake);
      expect(instant.status).toBe("failed");
      if (instant.status === "failed") expect(instant.message).toContain("could not be opened");
      now.mockReturnValueOnce(2_000).mockReturnValueOnce(2_300);
      await expect(pickWithWebEyeDropper(Fake)).resolves.toEqual({ status: "cancelled" });
    } finally {
      now.mockRestore();
    }
  });

  it("web picker: other errors are failures with a message", async () => {
    class Fake { async open(): Promise<{ sRGBHex: string }> { throw new DOMException("nope", "NotAllowedError"); } }
    const outcome = await pickWithWebEyeDropper(Fake);
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.message).toContain("nope");
  });

  it("web picker: missing API is a failure, not a cancellation", async () => {
    const outcome = await pickWithWebEyeDropper(null);
    expect(outcome.status).toBe("failed");
  });

  it("native picker: passes picked and cancelled through, normalizing hex", async () => {
    await expect(pickWithNativePicker(async () => ({ status: "picked", hex: "#336699".toUpperCase() })))
      .resolves.toEqual({ status: "picked", hex: "#336699" });
    await expect(pickWithNativePicker(async () => ({ status: "cancelled" })))
      .resolves.toEqual({ status: "cancelled" });
  });

  it("native picker: command errors are failures carrying the native message", async () => {
    const outcome = await pickWithNativePicker(async () => {
      throw { kind: "failed", message: "The desktop portal refused the color pick." };
    });
    expect(outcome).toEqual({ status: "failed", message: "The desktop portal refused the color pick." });
  });

  it("native picker: blank error messages map to the generic failure", async () => {
    for (const thrown of ["", "  ", { message: "" }, { kind: "failed", message: " " }]) {
      const outcome = await pickWithNativePicker(async () => { throw thrown; });
      expect(outcome.status).toBe("failed");
      if (outcome.status === "failed") expect(outcome.message.trim()).not.toBe("");
    }
  });

  it("native picker: a never-answering command times out as a failure", async () => {
    // The native waits are bounded; the frontend bound (720 s default,
    // shortened here) covers a lost IPC reply or wedged command,
    // which would otherwise lock the form indefinitely.
    vi.useFakeTimers();
    try {
      let settle!: (result: unknown) => void;
      const pending = pickWithNativePicker(
        () => new Promise(resolve => { settle = resolve; }), 1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(pending).resolves.toEqual(
        { status: "failed", message: "The system color picker did not answer in time; finish or cancel it before picking again." });
      // A late answer after the timeout is discarded, not applied.
      settle({ status: "picked", hex: "#336699" });
      await vi.advanceTimersByTimeAsync(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("native picker: the default bound is exactly 720 s", async () => {
    vi.useFakeTimers();
    try {
      let resolved = false;
      const pending = pickWithNativePicker(() => new Promise(() => {}))
        .then(outcome => { resolved = true; return outcome; });
      await vi.advanceTimersByTimeAsync(719_999);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toEqual(
        { status: "failed", message: "The system color picker did not answer in time; finish or cancel it before picking again." });
    } finally {
      vi.useRealTimers();
    }
  });

  it("native picker: malformed results are failures", async () => {
    expect((await pickWithNativePicker(async () => ({ status: "picked", hex: "red" }))).status).toBe("failed");
    expect((await pickWithNativePicker(async () => null)).status).toBe("failed");
  });

  it("routes by platform: native on macOS/Linux, web EyeDropper on Windows", async () => {
    const nativeInvoke = vi.fn(async (_command: string, _args?: Record<string, unknown>) => ({ status: "cancelled" }));
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    await pickScreenColor({ platform: "macos", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
    await pickScreenColor({ platform: "linux", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
    expect(nativeInvoke).toHaveBeenCalledTimes(2);
    expect(nativeInvoke).toHaveBeenCalledWith("pick_screen_color");
    await expect(pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake }))
      .resolves.toEqual({ status: "picked", hex: "#010203" });
    // Windows takes the host lock around the web pick instead of the
    // native pick command.
    expect(nativeInvoke.mock.calls.map(([command]) => command)).toEqual([
      "pick_screen_color", "pick_screen_color", "acquire_color_pick_lock", "release_color_pick_lock",
    ]);
  });

  it("windows: an explicit null EyeDropper is a failure, not a re-detect", async () => {
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    vi.stubGlobal("EyeDropper", Fake);
    try {
      const outcome = await pickScreenColor({ platform: "windows", eyeDropper: null, nativeAvailable: true });
      expect(outcome).toEqual({ status: "failed", message: "This system has no color picker ChemDraft can use." });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("detects the dialog platform, Linux included", () => {
    try {
      for (const [platform, expected] of [["MacIntel", "macos"], ["Linux x86_64", "linux"], ["Win32", "windows"], ["", "windows"]] as const) {
        vi.stubGlobal("navigator", { platform });
        expect(detectDialogPlatform()).toBe(expected);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("windows: undefined EyeDropper dep detects, like pickerAvailable", async () => {
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    vi.stubGlobal("EyeDropper", Fake);
    try {
      await expect(pickScreenColor({ platform: "windows", eyeDropper: undefined }))
        .resolves.toEqual({ status: "picked", hex: "#010203" });
      expect(pickerAvailable({ platform: "windows", eyeDropper: undefined })).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("native unavailable (web build) is a failure; malformed web results too", async () => {
    const nativeInvoke = vi.fn(async () => ({ status: "cancelled" }));
    expect(await pickScreenColor({ platform: "linux", nativeAvailable: false, nativeInvoke }))
      .toEqual({ status: "failed", message: "The system color picker is only available in the desktop app." });
    expect(nativeInvoke).not.toHaveBeenCalled();
    class Empty { async open() { return {} as { sRGBHex: string }; } }
    expect((await pickWithWebEyeDropper(Empty)).status).toBe("failed");
    expect((await pickWithNativePicker(async () => ({ status: "picked", hex: 42 }))).status).toBe("failed");
    expect((await pickWithNativePicker(async () => ({ status: "mystery" }))).status).toBe("failed");
    // Tauri ACL denials reject with a bare string; it must surface as-is.
    await expect(pickWithNativePicker(async () => { throw "pick_screen_color not allowed"; }))
      .resolves.toEqual({ status: "failed", message: "pick_screen_color not allowed" });
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    expect(detectEyeDropper({ EyeDropper: Fake })).toBe(Fake);
    expect(detectEyeDropper({ EyeDropper: 42 as never })).toBeNull();
  });

  it("web picker: abort signal is forwarded and aborts as a cancellation", async () => {
    let seen: AbortSignal | undefined;
    class Fake {
      open(options?: { signal?: AbortSignal }) {
        seen = options?.signal;
        return new Promise<{ sRGBHex: string }>((_resolve, reject) =>
          seen?.addEventListener("abort", () => reject(new DOMException("abort", "AbortError"))));
      }
    }
    const abort = new AbortController();
    const pending = pickScreenColor({ platform: "windows", eyeDropper: Fake, signal: abort.signal });
    // Forwarded through the internal abort controller.
    expect(seen).toBeDefined();
    expect(seen!.aborted).toBe(false);
    abort.abort();
    await expect(pending).resolves.toEqual({ status: "cancelled" });
  });

  it("web picker: an already-aborted signal cancels immediately", async () => {
    let seen: AbortSignal | undefined;
    class Fake {
      open(options?: { signal?: AbortSignal }) {
        seen = options?.signal;
        return new Promise<{ sRGBHex: string }>((_resolve, reject) => {
          if (seen?.aborted) reject(new DOMException("abort", "AbortError"));
          else seen?.addEventListener("abort", () => reject(new DOMException("abort", "AbortError")));
        });
      }
    }
    const abort = new AbortController();
    abort.abort();
    await expect(pickScreenColor({ platform: "windows", eyeDropper: Fake, signal: abort.signal }))
      .resolves.toEqual({ status: "cancelled" });
    expect(seen!.aborted).toBe(true);
  });

  it("web picker: single-flight and timeout match the native paths", async () => {
    class Hanging {
      open(options?: { signal?: AbortSignal }) {
        return new Promise<{ sRGBHex: string }>((_resolve, reject) =>
          options?.signal?.addEventListener("abort", () => reject(new DOMException("abort", "AbortError"))));
      }
    }
    const first = pickWithWebEyeDropper(Hanging, undefined, 20);
    await expect(pickWithWebEyeDropper(Hanging)).resolves.toEqual(
      { status: "failed", message: "A system color pick is already in progress." });
    await expect(first).resolves.toEqual(
      { status: "failed", message: "The system color picker did not answer in time; finish or cancel it before picking again." });
    // Flag releases once the timed-out pick settles; a later pick works.
    // (The never-settling latch case is covered below.)
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    await expect(pickWithWebEyeDropper(Fake)).resolves.toEqual({ status: "picked", hex: "#010203" });
    // A pick already up in another dialog surfaces as the same message.
    class Busy {
      async open(): Promise<{ sRGBHex: string }> { throw new DOMException("busy", "InvalidStateError"); }
    }
    await expect(pickWithWebEyeDropper(Busy)).resolves.toEqual(
      { status: "failed", message: "A system color pick is already in progress." });
  });

  it("web picker: timeout outcome resolves while open() never settles; flag stays latched", async () => {
    let settle!: (result: { sRGBHex: string }) => void;
    class NeverSettles {
      open() { return new Promise<{ sRGBHex: string }>(resolve => { settle = resolve; }); }
    }
    await expect(pickWithWebEyeDropper(NeverSettles, undefined, 20)).resolves.toEqual(
      { status: "failed", message: "The system color picker did not answer in time; finish or cancel it before picking again." });
    // Still latched: the abandoned picker may still be up.
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    await expect(pickWithWebEyeDropper(Fake)).resolves.toEqual(
      { status: "failed", message: "A system color pick is already in progress." });
    settle({ sRGBHex: "#aabbcc" });
    await vi.waitFor(async () => {
      await expect(pickWithWebEyeDropper(Fake)).resolves.toEqual({ status: "picked", hex: "#010203" });
    });
  });

  it("availability follows the platform picker", () => {
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    expect(pickerAvailable({ platform: "windows", eyeDropper: Fake, nativeAvailable: false })).toBe(true);
    expect(pickerAvailable({ platform: "windows", eyeDropper: null, nativeAvailable: true })).toBe(false);
    expect(pickerAvailable({ platform: "macos", eyeDropper: null, nativeAvailable: true })).toBe(true);
    expect(pickerAvailable({ platform: "linux", eyeDropper: null, nativeAvailable: false })).toBe(false);
  });
});

describe("windows host pick lock", () => {
  it("a denied lock fails without opening the picker", async () => {
    let opened = false;
    class Fake { async open() { opened = true; return { sRGBHex: "#010203" }; } }
    const calls: [string, string][] = [];
    const nativeInvoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
      calls.push([command, String(args?.token)]);
      if (command === "acquire_color_pick_lock") {
        throw { kind: "failed", message: "A system color pick is already in progress." };
      }
    });
    await expect(pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake }))
      .resolves.toEqual({ status: "failed", message: "A system color pick is already in progress." });
    expect(opened).toBe(false);
    // A token-scoped release still fires: owner-checked host-side, it is a
    // no-op for a lease that was never granted, and frees one whose grant
    // reply was lost (next test).
    expect(calls.map(([command]) => command)).toEqual(["acquire_color_pick_lock", "release_color_pick_lock"]);
    expect(calls[1]![1]).toBe(calls[0]![1]);
  });

  it("a rejection after the host granted the lease still releases it", async () => {
    // The grant landed host-side but its reply was lost, so the invoke
    // rejects. Without the token-scoped release the lease would leak for
    // its full expiry and every later pick would report in-progress.
    let opened = false;
    class Fake { async open() { opened = true; return { sRGBHex: "#010203" }; } }
    let holder: string | null = null;
    let loseReply = true;
    const nativeInvoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
      const token = String(args?.token);
      if (command === "acquire_color_pick_lock") {
        if (holder !== null) throw { kind: "failed", message: "A system color pick is already in progress." };
        holder = token;
        if (loseReply) { loseReply = false; throw new Error("ipc reply lost"); }
      }
      if (command === "release_color_pick_lock" && holder === token) holder = null;
    });
    const outcome = await pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
    expect(outcome.status).toBe("failed");
    expect(opened).toBe(false);
    expect(holder).toBeNull();
    // The lock is really free: a later pick acquires and picks.
    await expect(pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake }))
      .resolves.toEqual({ status: "picked", hex: "#010203" });
  });

  it("a hung lock acquire times out, releases its token, and never opens", async () => {
    vi.useFakeTimers();
    try {
      let opened = false;
      class Fake { async open() { opened = true; return { sRGBHex: "#010203" }; } }
      const calls: [string, string][] = [];
      const nativeInvoke = vi.fn((command: string, args?: Record<string, unknown>) => {
        calls.push([command, String(args?.token)]);
        return command === "acquire_color_pick_lock"
          ? new Promise<void>(() => {})
          : Promise.resolve();
      });
      const pending = pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(pending).resolves.toEqual(
        { status: "failed", message: "The system color picker could not start in time; try picking again." });
      expect(opened).toBe(false);
      expect(calls.map(([command]) => command)).toEqual(["acquire_color_pick_lock", "release_color_pick_lock"]);
      expect(calls[1]![1]).toBe(calls[0]![1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a grant landing after the acquire timeout releases itself", async () => {
    vi.useFakeTimers();
    try {
      class Fake { async open() { return { sRGBHex: "#010203" }; } }
      let grantAcquire!: () => void;
      const calls: [string, string][] = [];
      const nativeInvoke = vi.fn((command: string, args?: Record<string, unknown>) => {
        calls.push([command, String(args?.token)]);
        return command === "acquire_color_pick_lock"
          ? new Promise<void>(resolve => { grantAcquire = resolve; })
          : Promise.resolve();
      });
      const pending = pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(pending).resolves.toEqual(
        { status: "failed", message: "The system color picker could not start in time; try picking again." });
      // Timeout release fired first; the late grant must release again,
      // or the lease leaks (the first release preceded the grant).
      expect(calls.map(([command]) => command)).toEqual(["acquire_color_pick_lock", "release_color_pick_lock"]);
      grantAcquire();
      await vi.waitFor(() => expect(calls).toHaveLength(3));
      expect(calls[2]).toEqual(["release_color_pick_lock", calls[0]![1]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a rejection landing after the acquire timeout still releases the granted lease", async () => {
    // The timeout's immediate release is processed before the host grants;
    // the host then grants but the reply is lost, so the acquire rejects
    // late. That rejection must release too (owner-checked, so a no-op if
    // never granted) or the lease leaks for its full 900 s expiry. The
    // outcome keeps the timeout message, and nothing goes unhandled.
    vi.useFakeTimers();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      class Fake { async open() { return { sRGBHex: "#010203" }; } }
      let rejectAcquire!: (error: Error) => void;
      let holder: string | null = null;
      const calls: [string, string][] = [];
      const nativeInvoke = vi.fn((command: string, args?: Record<string, unknown>) => {
        const token = String(args?.token);
        calls.push([command, token]);
        if (command === "acquire_color_pick_lock") {
          return new Promise<void>((_resolve, reject) => { rejectAcquire = reject; });
        }
        if (holder === token) holder = null;
        return Promise.resolve();
      });
      const pending = pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(pending).resolves.toEqual(
        { status: "failed", message: "The system color picker could not start in time; try picking again." });
      // Immediate release fired before any grant: nothing to free yet.
      expect(calls.map(([command]) => command)).toEqual(["acquire_color_pick_lock", "release_color_pick_lock"]);
      expect(holder).toBeNull();
      // Host grants, reply lost: the acquire rejects late.
      holder = calls[0]![1];
      rejectAcquire(new Error("ipc reply lost after grant"));
      await vi.waitFor(() => expect(calls).toHaveLength(3));
      expect(calls[2]).toEqual(["release_color_pick_lock", calls[0]![1]]);
      expect(holder).toBeNull();
      vi.useRealTimers();
      // Let Node report any rejection still unhandled before checking.
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      vi.useRealTimers();
    }
  });

  it("release waits for open() to settle, not the timeout outcome", async () => {
    vi.useFakeTimers();
    try {
      let settle!: (result: { sRGBHex: string }) => void;
      class Hanging { open() { return new Promise<{ sRGBHex: string }>(resolve => { settle = resolve; }); } }
      const commands: string[] = [];
      const nativeInvoke = vi.fn(async (command: string) => { commands.push(command); });
      const pending = pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Hanging });
      await vi.waitFor(() => expect(commands).toEqual(["acquire_color_pick_lock"]));
      await vi.advanceTimersByTimeAsync(600_000);
      await expect(pending).resolves.toEqual(
        { status: "failed", message: "The system color picker did not answer in time; finish or cancel it before picking again." });
      // Outcome resolved but picker may still be up: lock still held.
      expect(commands).toEqual(["acquire_color_pick_lock"]);
      settle({ sRGBHex: "#aabbcc" });
      await vi.waitFor(() => expect(commands).toEqual(["acquire_color_pick_lock", "release_color_pick_lock"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("a retry into the latched same-realm flag releases its own lease", async () => {
    // First open() hangs; its lease eventually expires host-side, so a
    // retry's acquire succeeds — but the local flag is still latched and
    // the retry must release the lease it just took, not leak it.
    let settle!: (result: { sRGBHex: string }) => void;
    class Hanging { open() { return new Promise<{ sRGBHex: string }>(resolve => { settle = resolve; }); } }
    const calls: [string, string][] = [];
    const nativeInvoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
      calls.push([command, String(args?.token)]);
    });
    const first = pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Hanging });
    await vi.waitFor(() => expect(calls.map(([command]) => command)).toEqual(["acquire_color_pick_lock"]));
    await expect(pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Hanging }))
      .resolves.toEqual({ status: "failed", message: "A system color pick is already in progress." });
    // Second acquire released with its own token; first lease still held.
    expect(calls.map(([command]) => command)).toEqual(
      ["acquire_color_pick_lock", "acquire_color_pick_lock", "release_color_pick_lock"]);
    expect(calls[2]![1]).toBe(calls[1]![1]);
    expect(calls[1]![1]).not.toBe(calls[0]![1]);
    settle({ sRGBHex: "#aabbcc" });
    await expect(first).resolves.toEqual({ status: "picked", hex: "#aabbcc" });
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    expect(calls[3]).toEqual(["release_color_pick_lock", calls[0]![1]]);
  });

  it("aborting during the lock acquire never opens the picker and releases", async () => {
    let opened = false;
    class Fake { async open() { opened = true; return { sRGBHex: "#010203" }; } }
    let grantAcquire!: () => void;
    const commands: string[] = [];
    const nativeInvoke = vi.fn((command: string) => {
      commands.push(command);
      return command === "acquire_color_pick_lock"
        ? new Promise<void>(resolve => { grantAcquire = resolve; })
        : Promise.resolve();
    });
    const abort = new AbortController();
    const pending = pickScreenColor(
      { platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake, signal: abort.signal });
    await vi.waitFor(() => expect(commands).toEqual(["acquire_color_pick_lock"]));
    abort.abort();
    grantAcquire();
    await expect(pending).resolves.toEqual({ status: "cancelled" });
    expect(opened).toBe(false);
    expect(commands).toEqual(["acquire_color_pick_lock", "release_color_pick_lock"]);
  });
  it("the outcome waits for the lock release to land", async () => {
    // Form unlocks on the outcome; if release were still in flight, an
    // immediate re-pick would hit our own lease and fail spuriously.
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    let landRelease!: () => void;
    const commands: string[] = [];
    const nativeInvoke = vi.fn((command: string) => {
      commands.push(command);
      return command === "release_color_pick_lock"
        ? new Promise<void>(resolve => { landRelease = resolve; })
        : Promise.resolve();
    });
    let resolved = false;
    const pending = pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake })
      .then(outcome => { resolved = true; return outcome; });
    await vi.waitFor(() => expect(commands).toEqual(["acquire_color_pick_lock", "release_color_pick_lock"]));
    expect(resolved).toBe(false);
    landRelease();
    await expect(pending).resolves.toEqual({ status: "picked", hex: "#010203" });
  });

  it("a synchronously throwing release cannot leak or break the pick", async () => {
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    const nativeInvoke = vi.fn((command: string): Promise<void> => {
      if (command === "release_color_pick_lock") throw new Error("ipc boom");
      return Promise.resolve();
    });
    await expect(pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake }))
      .resolves.toEqual({ status: "picked", hex: "#010203" });
    // Same-realm flag cleared despite the throw: a later pick works.
    await expect(pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake }))
      .resolves.toEqual({ status: "picked", hex: "#010203" });
  });

  it("a never-settling release cannot lock the outcome past its bound", async () => {
    vi.useFakeTimers();
    try {
      class Fake { async open() { return { sRGBHex: "#010203" }; } }
      const nativeInvoke = vi.fn((command: string) =>
        command === "release_color_pick_lock" ? new Promise<void>(() => {}) : Promise.resolve());
      const pending = pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(pending).resolves.toEqual({ status: "picked", hex: "#010203" });
    } finally {
      vi.useRealTimers();
    }
  });

});
