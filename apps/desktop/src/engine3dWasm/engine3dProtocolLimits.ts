/**
 * The Interactive 3D protocol's bounds and log summaries, as the shell's sidecar session enforces
 * them (`normalize_engine3d_protocol_lines`, `engine3d_protocol_line_summary` in src-tauri/src/lib.rs),
 * for the WebAssembly module host, which has no Rust in front of it.
 */

/** The most protocol lines one batch may carry (`ENGINE3D_MAX_BATCH_LINES`). */
export const ENGINE3D_MAX_BATCH_LINES = 128;
/** The longest protocol line in UTF-8 bytes (`ENGINE3D_MAX_MESSAGE_BYTES`, the engine's `DefaultEngine3DMaxMessageBytes`). */
export const ENGINE3D_MAX_MESSAGE_BYTES = 4_194_304;
/** The most lines one request prints (createSession: response, ready, embed, initial-relax, energyChanged). */
export const ENGINE3D_MAX_LINES_PER_REQUEST = 5;
/** The most reply lines that may wait unread: 128 createSessions of 5 lines each. */
export const ENGINE3D_MAX_UNREAD_LINES = 640;
/** The most reply bytes that may wait unread (64 MB). */
export const ENGINE3D_MAX_UNREAD_BYTES = 67_108_864;
/** The most diagnostic characters one reply carries. */
export const ENGINE3D_MAX_DIAGNOSTIC_CHARS = 65_536;

/** Check a batch as the shell does, throwing its exact text (in its order) for a refused one. */
export function normalizeEngine3dProtocolLines(lines: readonly string[], allowEmpty: boolean): string[] {
  if (lines.length === 0 && !allowEmpty) {
    throw new Error("Interactive 3D protocol batch cannot be empty.");
  }
  if (lines.length > ENGINE3D_MAX_BATCH_LINES) {
    throw new Error(`Interactive 3D protocol batch cannot exceed ${ENGINE3D_MAX_BATCH_LINES} messages.`);
  }
  for (const line of lines) {
    if (line.includes("\n") || line.includes("\r")) {
      throw new Error("Interactive 3D protocol messages must be one JSON object per line.");
    }
    if (engine3dUtf8ByteLength(line) > ENGINE3D_MAX_MESSAGE_BYTES) {
      throw new Error(`Interactive 3D protocol message exceeds ${ENGINE3D_MAX_MESSAGE_BYTES} bytes.`);
    }
  }
  return [...lines];
}

/**
 * The UTF-8 length `TextEncoder` would give, without allocating the encoding (lines reach 4 MB). A
 * lone surrogate counts 3 bytes, as the U+FFFD that `TextEncoder` writes for it.
 */
export function engine3dUtf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * A protocol line as its type and the fields that say what happened (event type, ok/error, reason,
 * error text, request id), never its payload. Every field is untrusted text: a decoded line break
 * in any of them must not start a second log line.
 */
export function engine3dProtocolLineSummary(line: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    parsed = undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return `unparsed line (${engine3dUtf8ByteLength(line)} bytes)`;
  }
  const message = parsed as Record<string, unknown>;
  const raw = (key: string): string | undefined => {
    const value = message[key];
    return typeof value === "string" ? value : undefined;
  };
  const text = (key: string): string | undefined => {
    const value = raw(key);
    return value === undefined ? undefined : engine3dLogField(value);
  };
  let summary = text("type") ?? "untyped";
  const eventType = text("eventType");
  if (eventType !== undefined) summary += ` ${eventType}`;
  if (message.ok === true) summary += " ok";
  else if (message.ok === false) summary += " failed";
  const reason = text("reason");
  if (reason !== undefined) summary += ` reason=${reason}`;
  const error = raw("error") ?? raw("message");
  if (error !== undefined) summary += `: ${engine3dLogText(error)}`;
  const requestId = text("requestId");
  if (requestId !== undefined) summary += ` (${requestId})`;
  return summary;
}

/** Untrusted text for one log line: control characters become spaces and it stops at 300 characters. */
export function engine3dLogText(text: string): string {
  return engine3dLogBounded(text, 300);
}

/** A protocol identifier for one log line: control characters become spaces, at most 80 characters. */
export function engine3dLogField(text: string): string {
  return engine3dLogBounded(text, 80);
}

function engine3dLogBounded(text: string, limit: number): string {
  // Code points, as Rust's `chars()`; Cc is Rust's `char::is_control`. Iterated, not `Array.from`,
  // so a 4 MB error text costs only the characters kept.
  let bounded = "";
  let taken = 0;
  for (const character of text) {
    if (taken === limit) break;
    bounded += /\p{Cc}/u.test(character) ? " " : character;
    taken += 1;
  }
  return bounded;
}
