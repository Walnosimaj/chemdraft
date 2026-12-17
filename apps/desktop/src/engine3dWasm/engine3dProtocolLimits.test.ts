import { describe, expect, it } from "vitest";
import {
  ENGINE3D_MAX_BATCH_LINES,
  ENGINE3D_MAX_DIAGNOSTIC_CHARS,
  ENGINE3D_MAX_LINES_PER_REQUEST,
  ENGINE3D_MAX_MESSAGE_BYTES,
  ENGINE3D_MAX_UNREAD_BYTES,
  ENGINE3D_MAX_UNREAD_LINES,
  engine3dLogField,
  engine3dLogText,
  engine3dProtocolLineSummary,
  engine3dUtf8ByteLength,
  normalizeEngine3dProtocolLines
} from "./engine3dProtocolLimits";

describe("the Interactive 3D protocol limits", () => {
  it("are the shell's numbers", () => {
    expect(ENGINE3D_MAX_BATCH_LINES).toBe(128);
    expect(ENGINE3D_MAX_MESSAGE_BYTES).toBe(4_194_304);
    expect(ENGINE3D_MAX_LINES_PER_REQUEST).toBe(5);
    expect(ENGINE3D_MAX_UNREAD_LINES).toBe(640);
    expect(ENGINE3D_MAX_UNREAD_BYTES).toBe(67_108_864);
    expect(ENGINE3D_MAX_DIAGNOSTIC_CHARS).toBe(65_536);
  });

  // engine3d_log_summarizes_protocol_lines_without_payloads (src-tauri/src/lib.rs)
  it("summarize protocol lines without payloads", () => {
    expect(engine3dProtocolLineSummary(
      "{\"protocolVersion\":2,\"requestId\":\"engine3d-4\",\"type\":\"beginDrag\",\"sessionId\":\"s1\",\"atomId\":\"a1\"}"
    )).toBe("beginDrag (engine3d-4)");
    expect(engine3dProtocolLineSummary(
      "{\"protocolVersion\":2,\"requestId\":\"engine3d-4\",\"sessionId\":\"s1\",\"type\":\"response\",\"ok\":true}"
    )).toBe("response ok (engine3d-4)");
    expect(engine3dProtocolLineSummary(
      "{\"protocolVersion\":2,\"requestId\":\"engine3d-5\",\"sessionId\":\"s1\",\"type\":\"response\",\"ok\":false,\"error\":\"Unknown dragged atom id.\"}"
    )).toBe("response failed: Unknown dragged atom id. (engine3d-5)");
    const coordinates = engine3dProtocolLineSummary(
      "{\"protocolVersion\":2,\"requestId\":\"engine3d-6.event\",\"sessionId\":\"s1\",\"type\":\"event\",\"eventType\":\"coordinatesChanged\",\"coordinateRevision\":7,\"reason\":\"settle\",\"coords3dByAtomId\":{\"a1\":{\"x\":1.25,\"y\":0,\"z\":0}}}"
    );
    expect(coordinates).toBe("event coordinatesChanged reason=settle (engine3d-6.event)");
    expect(coordinates).not.toContain("1.25");
    expect(engine3dProtocolLineSummary("not json")).toBe("unparsed line (8 bytes)");
    expect(engine3dLogText("a\nb")).toBe("a b");
    expect(Array.from(engine3dLogText("x".repeat(400)))).toHaveLength(300);

    // Decoded line breaks in metadata stay on one line, and long metadata is bounded.
    const hostile = engine3dProtocolLineSummary(
      `{"type":"event\\nforged","eventType":"a\\rb","reason":"r\\nq","requestId":"${"i".repeat(200)}"}`
    );
    expect(hostile).not.toMatch(/[\n\r]/);
    expect(hostile.startsWith("event forged a b reason=r q (")).toBe(true);
    expect(hostile.match(/i/g)).toHaveLength(80);
  });

  it("summarize the way the shell does in the cases JSON parsers disagree on", () => {
    // Only string values count; `message` stands in for a non-string `error`; sizes are UTF-8 bytes.
    expect(engine3dProtocolLineSummary("{\"type\":7,\"ok\":\"yes\",\"error\":3,\"message\":\"m\"}")).toBe("untyped: m");
    expect(engine3dProtocolLineSummary("[1]")).toBe("unparsed line (3 bytes)");
    expect(engine3dProtocolLineSummary("é")).toBe("unparsed line (2 bytes)");
    expect(engine3dLogField("é".repeat(100))).toBe("é".repeat(80));
    // Code points, not UTF-16 units: an astral character is one of the 80.
    expect(Array.from(engine3dLogField("😀".repeat(100)))).toHaveLength(80);
    expect(engine3dLogText("a\u0000b\u007fc\u0085d")).toBe("a b c d");
  });

  it("count UTF-8 bytes as TextEncoder does", () => {
    for (const text of ["", "abc", "é", "€", "😀", "a\ud800b", "\udc00", "x😀é€"]) {
      expect(engine3dUtf8ByteLength(text), JSON.stringify(text)).toBe(new TextEncoder().encode(text).length);
    }
  });

  // engine3d_protocol_batches_are_bounded_ndjson (src-tauri/src/lib.rs)
  it("bound batches to the shell's NDJSON limits with its exact texts", () => {
    expect(normalizeEngine3dProtocolLines(["{}"], false)).toEqual(["{}"]);
    expect(() => normalizeEngine3dProtocolLines([], false)).toThrow(
      new Error("Interactive 3D protocol batch cannot be empty."));
    expect(normalizeEngine3dProtocolLines([], true)).toEqual([]);
    expect(() => normalizeEngine3dProtocolLines(["{}\n{}"], false)).toThrow(
      new Error("Interactive 3D protocol messages must be one JSON object per line."));
    expect(() => normalizeEngine3dProtocolLines(["{}\r"], false)).toThrow(
      new Error("Interactive 3D protocol messages must be one JSON object per line."));
    expect(() => normalizeEngine3dProtocolLines(["x".repeat(4_194_305)], false)).toThrow(
      new Error("Interactive 3D protocol message exceeds 4194304 bytes."));
    expect(normalizeEngine3dProtocolLines(["x".repeat(4_194_304)], false)).toHaveLength(1);
    // Bytes, not characters: two-byte characters reach the limit at half the length.
    expect(() => normalizeEngine3dProtocolLines(["é".repeat(2_097_153)], false)).toThrow(
      new Error("Interactive 3D protocol message exceeds 4194304 bytes."));
    expect(() => normalizeEngine3dProtocolLines(Array.from({ length: 129 }, () => "{}"), false)).toThrow(
      new Error("Interactive 3D protocol batch cannot exceed 128 messages."));
    expect(normalizeEngine3dProtocolLines(Array.from({ length: 128 }, () => "{}"), false)).toHaveLength(128);
  });

  it("refuse in the shell's order", () => {
    // Too many lines is reported before a bad line; a line break before the size of a later line.
    expect(() => normalizeEngine3dProtocolLines([...Array.from({ length: 128 }, () => "{}"), "a\nb"], true)).toThrow(
      "Interactive 3D protocol batch cannot exceed 128 messages.");
    expect(() => normalizeEngine3dProtocolLines(["a\nb", "x".repeat(4_194_305)], false)).toThrow(
      "Interactive 3D protocol messages must be one JSON object per line.");
    expect(() => normalizeEngine3dProtocolLines(["x".repeat(4_194_305), "a\nb"], false)).toThrow(
      "Interactive 3D protocol message exceeds 4194304 bytes.");
  });
});
