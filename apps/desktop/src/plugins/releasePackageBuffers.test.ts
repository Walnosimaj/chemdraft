import { afterEach, describe, expect, it, vi } from "vitest";

import {
  canReleasePackageBuffers,
  releaseArrayBuffer,
  releaseArrayBuffers,
  releaseBytes
} from "./releasePackageBuffers";

const hasTransfer = typeof (ArrayBuffer.prototype as { transfer?: unknown }).transfer === "function";
const originalTransfer = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "transfer");

/** Make this engine look like WebKit on macOS 13: no `ArrayBuffer.prototype.transfer`. */
function removeTransfer(): void {
  Object.defineProperty(ArrayBuffer.prototype, "transfer", { value: undefined, configurable: true, writable: true });
}

afterEach(() => {
  if (originalTransfer) Object.defineProperty(ArrayBuffer.prototype, "transfer", originalTransfer);
  else delete (ArrayBuffer.prototype as { transfer?: unknown }).transfer;
  vi.restoreAllMocks();
});

describe("releaseArrayBuffer", () => {
  it.skipIf(!hasTransfer)("empties the buffer at once, so every view onto it reads as empty", () => {
    const bytes = new Uint8Array(4096).fill(7);
    const view = bytes.subarray(10, 20);

    expect(releaseArrayBuffer(bytes.buffer)).toBe(true);

    expect(bytes.buffer.byteLength).toBe(0);
    expect(bytes.byteLength).toBe(0);
    expect(view.byteLength).toBe(0);
  });

  it.skipIf(!hasTransfer)("is idempotent and reports that a second call released nothing", () => {
    const buffer = new ArrayBuffer(64);
    expect(releaseArrayBuffer(buffer)).toBe(true);
    expect(releaseArrayBuffer(buffer)).toBe(false);
    expect(buffer.byteLength).toBe(0);
  });

  it("does nothing, and does not throw, where the engine has no ArrayBuffer.prototype.transfer", () => {
    removeTransfer();
    expect(canReleasePackageBuffers()).toBe(false);
    const bytes = new Uint8Array(1024).fill(9);

    expect(releaseArrayBuffer(bytes.buffer)).toBe(false);

    // The caller still owns a working buffer; it was only told nothing was freed.
    expect(bytes.byteLength).toBe(1024);
    expect(bytes[0]).toBe(9);
  });

  it("never throws for a missing buffer, a shared buffer or a transfer that throws", () => {
    expect(releaseArrayBuffer(undefined)).toBe(false);
    expect(releaseArrayBuffer(null)).toBe(false);
    expect(releaseArrayBuffer(new SharedArrayBuffer(8))).toBe(false);

    const hostile = new ArrayBuffer(8);
    Object.defineProperty(hostile, "transfer", {
      value: () => {
        throw new TypeError("cannot detach");
      }
    });
    expect(() => releaseArrayBuffer(hostile)).not.toThrow();
    expect(releaseArrayBuffer(hostile)).toBe(false);
    expect(hostile.byteLength).toBe(8);
  });
});

describe("releaseBytes", () => {
  it.skipIf(!hasTransfer)("empties the buffer behind a view that covers all of it", () => {
    const bytes = new Uint8Array(256).fill(1);
    expect(releaseBytes(bytes)).toBe(true);
    expect(bytes.byteLength).toBe(0);
  });

  it("leaves a buffer alone when the view covers only part of it, because other views may still need it", () => {
    const whole = new Uint8Array(256).fill(5);
    const tail = whole.subarray(64);
    const head = whole.subarray(0, 64);

    expect(releaseBytes(tail)).toBe(false);
    expect(releaseBytes(head)).toBe(false);

    expect(whole.byteLength).toBe(256);
    expect(whole[100]).toBe(5);
  });
});

describe("releaseArrayBuffers", () => {
  it.skipIf(!hasTransfer)("counts the buffers it emptied and skips the empty ones", () => {
    const first = new ArrayBuffer(16);
    const second = new ArrayBuffer(16);
    expect(releaseArrayBuffers([first, undefined, new ArrayBuffer(0), second])).toBe(2);
    expect(first.byteLength + second.byteLength).toBe(0);
  });
});
