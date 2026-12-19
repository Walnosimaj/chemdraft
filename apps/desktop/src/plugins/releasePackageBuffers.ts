/**
 * Give a big plugin-package buffer back the moment nothing needs it.
 *
 * A package can be up to 200 MiB. Dropping the last reference to such a buffer only makes it
 * *collectable*: the engine frees an ArrayBuffer's backing store at a later garbage collection, and
 * collections are driven by the JavaScript heap, not by external memory, so a webview can hold
 * hundreds of MiB for minutes after an install, a refusal or a cancel. Emptying the buffer
 * with `ArrayBuffer.prototype.transfer(0)` detaches it and frees the backing store at once, without
 * waiting for a collection and without depending on every reference having been found and dropped.
 *
 * `transfer` comes with WebKit/Safari 17.4 and later, so an older macOS WebKit webview lacks it; it is
 * present in WebView2 (Windows) and in current WebKitGTK. Where it is missing every function here
 * does nothing and returns `false`; callers must still drop their own references, and an install never fails or is refused because release was unavailable. Nothing here
 * throws.
 *
 * ## Views
 *
 * Emptying a buffer detaches every view onto it. Release a buffer only when no view that is still
 * needed shares it. {@link releaseBytes} refuses a view that covers only part of its buffer for that
 * reason (for example a Node `Buffer` slice from the shared pool, or the ZIP inside a response that
 * also carries a checksum header): the owner of the whole buffer releases that with
 * {@link releaseArrayBuffer}.
 */

/** Where the method is missing (older WebKit) or stubbed away (tests), buffers are only dropped, not released early. */
export function canReleasePackageBuffers(): boolean {
  return typeof (ArrayBuffer.prototype as { transfer?: unknown }).transfer === "function";
}

/**
 * Empty `buffer` now. Returns whether memory was actually given back: `false` for a missing or
 * already-empty buffer, a SharedArrayBuffer, or an engine without `ArrayBuffer.prototype.transfer`.
 * Never throws.
 */
export function releaseArrayBuffer(buffer: ArrayBufferLike | null | undefined): boolean {
  try {
    if (!buffer || buffer.byteLength === 0) return false;
    // Not `instanceof`: a buffer from another realm (a worker, an iframe) is still an ArrayBuffer.
    if (Object.prototype.toString.call(buffer) !== "[object ArrayBuffer]") return false;
    const transfer = (buffer as { transfer?: unknown }).transfer;
    if (typeof transfer !== "function") return false;
    // transfer(0) allocates nothing, copies nothing, detaches `buffer` and frees its backing store.
    transfer.call(buffer, 0);
    return buffer.byteLength === 0;
  } catch {
    return false;
  }
}

/**
 * Empty the buffer behind `bytes`, but only when `bytes` is that whole buffer. A narrower view could
 * share its buffer with data still in use, so it is left alone (and `false` is returned).
 */
export function releaseBytes(bytes: Uint8Array | null | undefined): boolean {
  try {
    if (!bytes) return false;
    const { buffer } = bytes;
    if (bytes.byteOffset !== 0 || bytes.byteLength !== buffer.byteLength) return false;
    return releaseArrayBuffer(buffer);
  } catch {
    return false;
  }
}

/** Release several buffers; returns how many gave memory back. Never throws. */
export function releaseArrayBuffers(buffers: Iterable<ArrayBufferLike | null | undefined>): number {
  let released = 0;
  for (const buffer of buffers) {
    if (releaseArrayBuffer(buffer)) released += 1;
  }
  return released;
}
