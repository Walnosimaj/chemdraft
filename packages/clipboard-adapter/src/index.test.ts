import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import roundingCases from "./clipboardSizeRounding.json";
import {
  MAX_CLIPBOARD_BYTES, MAX_CLIPBOARD_TEXT_BYTES, clipboardTextByteLength, clipboardSizeRefusalMessage,
  assertMolfilePasteCounts,
  guardClipboardPayload,
  detectMolfileFormat,
  extractRxnMolfileBlocks,
  findSingleReadableSdRecord,
  inspectClipboardPayload,
  isCdxType,
  isMarkupType,
  isVectorArtworkType,
  looksLikeInchi,
  looksLikeSmiles,
  looksLikeSmilesStrict,
  parseMolfileGraph,
  readMolfileCtab,
  smilesListCandidates,
  smilesListTokens,
  smilesListDecision
} from "./index";
import type { ClipboardReadPayload, ClipboardInspectionOptions } from "./index";
import { outsideReaderUnderTest, releaseReaderRun } from "./testSupport/readerUnderTest";

describe("SVG XML well-formedness", () => {
  const window = new JSDOM("").window;
  const parser = new window.DOMParser();
  const namespace = 'xmlns="http://www.w3.org/2000/svg"';
  const payloads = (text: string): ClipboardReadPayload[] => [
    ...["text/plain", "public.utf8-plain-text", "image/svg+xml", "public.svg", "public.svg-image"].map(type => ({
      types: [type], textItems: [{ type, text }]
    })),
    { types: ["image/svg+xml"], textItems: [], imageItems: [
      { type: "image/svg+xml", bytesBase64: Buffer.from(text).toString("base64") }
    ] }
  ];

  describe.each(["DOMParser", "headless"] as const)("%s", mode => {
    const options: ClipboardInspectionOptions = { svgParser: mode === "DOMParser" ? parser : null };

    it.each([
      '<svg xmlns="http://www.w3.org/2000/svg"><g xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#p"/></g></svg>',
      '<s:svg xmlns:s="http://www.w3.org/2000/svg"/>',
      '<s:svg width="1" xmlns:s="http://www.w3.org/2000/svg"><s:g><s:path d="M0 0"/></s:g></s:svg>'
    ])("preserves valid namespace scopes byte for byte: %s", text => {
      for (const payload of payloads(text)) {
        const result = inspectClipboardPayload(payload, options);
        expect(result.kind).toBe("image");
        if (result.kind === "image") expect(Buffer.from(result.image.bytesBase64, "base64").toString()).toBe(text);
      }
    });

    it.each([
      ['<svg><path d="M0 0L1 1"/></svg>', `<svg ${namespace}><path d="M0 0L1 1"/></svg>`],
      ['<svg><use xlink:href="#p"/></svg>', `<svg ${namespace} xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#p"/></svg>`],
      [`<svg ${namespace}><use xlink:href="#p"/></svg>`, `<svg xmlns:xlink="http://www.w3.org/1999/xlink" ${namespace}><use xlink:href="#p"/></svg>`],
      ['<svg xlink:href="#p"/>', `<svg ${namespace} xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#p"/>`],
      ['<?xml version="1.0"?><!-- <svg/> --><svg title="xmlns=\'unchanged\' >"><g xmlns="http://www.w3.org/2000/svg"/></svg>',
        `<?xml version="1.0"?><!-- <svg/> --><svg ${namespace} title="xmlns='unchanged' >"><g xmlns="http://www.w3.org/2000/svg"/></svg>`],
      ['<svg><g xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#p"/></g></svg>',
        `<svg ${namespace}><g xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#p"/></g></svg>`],
      ['<svg><g xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#p"/></g><use xlink:href="#p"/></svg>',
        `<svg ${namespace} xmlns:xlink="http://www.w3.org/1999/xlink"><g xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#p"/></g><use xlink:href="#p"/></svg>`],
      ['<svg><!-- xlink:href --><text>xlink:href</text><![CDATA[xlink:href]]></svg>',
        `<svg ${namespace}><!-- xlink:href --><text>xlink:href</text><![CDATA[xlink:href]]></svg>`]
    ])("stores missing namespaces in the picture on every SVG path: %s", (text, expected) => {
      for (const payload of payloads(text)) {
        const result = inspectClipboardPayload(payload, options);
        expect(result.kind).toBe("image");
        if (result.kind === "image") expect(Buffer.from(result.image.bytesBase64, "base64").toString()).toBe(expected);
        const fallback = inspectClipboardPayload({ ...payload,
          textItems: [...payload.textItems, { type: "text/plain", text: "CCO" }] }, options);
        expect(fallback).toMatchObject({ kind: "smiles", fallbackImage: { type: "image/svg+xml" } });
        if (fallback.kind === "smiles") expect(Buffer.from(fallback.fallbackImage!.bytesBase64, "base64").toString()).toBe(expected);
      }
    });

    it.each([
      ["<svg><script>alert(1)</script></svg>", /it contains a <script> element/],
      ["<svg><g></svg>", /it isn't well-formed XML:/],
      ['<svg xmlns="urn:wrong"/>', /the root must be <svg> in the SVG namespace/],
      ['<svg xmlns=""/>', /the root must be <svg> in the SVG namespace/],
      ['<foo:svg xmlns:foo="urn:wrong"/>', /the root must be <svg> in the SVG namespace/],
      ['<svg xmlns:xlink="urn:wrong"><use xlink:href="#p"/></svg>', /it contains an XML namespace that isn't allowed/]
    ])("retains specific refusals without replacing declared namespaces: %s", (text, problem) => {
      for (const payload of payloads(text)) {
        expect(inspectClipboardPayload(payload, options)).toMatchObject({ kind: "image-refused", message: expect.stringMatching(problem) });
      }
    });

    it.each([
      [`<svg ${namespace}><g undeclared:x="1"/></svg>`, /undeclared|unbound/i],
      [`<svg ${namespace}><undeclared:g/></svg>`, /undeclared|unbound/i],
      [`<svg ${namespace}>\n<!-- a -- b --></svg>`, /comment/i],
      [`<svg ${namespace}>\n<!-- a ---></svg>`, /comment/i],
      [`<!-- a -- b --><svg ${namespace}/>`, /comment/i],
      [`<svg ${namespace}/><!-- a --->`, /comment/i],
      [`<svg ${namespace} width="1" width="2"/>`, /duplicate attribute/i],
      [`<svg ${namespace}><g></svg>`, /closing tag|close tag/i],
      [`<svg ${namespace}><g xmlns:p="http://www.w3.org/1999/xlink"/><g p:x="1"/></svg>`, /undeclared|unbound/i],
      [`<svg ${namespace} xmlns:p="http://www.w3.org/1999/xlink" xmlns:q="http://www.w3.org/1999/xlink" p:href="#a" q:href="#b"/>`, /duplicate attribute/i]
    ])("refuses malformed XML on every SVG path: %s", (text, problem) => {
      for (const payload of payloads(text)) {
        const result = inspectClipboardPayload(payload, options);
        expect(result).toMatchObject({ kind: "image-refused", message: expect.stringContaining("Couldn't paste the SVG: it isn't well-formed XML:") });
        if (result.kind === "image-refused") expect(result.message).toMatch(problem);
      }
    });

    it("keeps declared prefixes, comments, CDATA styles and escaped text as the original picture", () => {
      const text = `<?xml version="1.0"?><svg ${namespace} xmlns:xlink="http://www.w3.org/1999/xlink"><!-- valid --><defs><path id="p"/></defs><style><![CDATA[path { fill: red; }]]></style><use xlink:href="#p"/><text>A &amp; B</text></svg>`;
      for (const payload of payloads(text)) {
        const result = inspectClipboardPayload(payload, options);
        expect(result.kind).toBe("image");
        if (result.kind === "image") expect(Buffer.from(result.image.bytesBase64, "base64").toString()).toBe(text);
      }
    });

    it("does not offer malformed SVG as a chemistry fallback picture", () => {
      for (const payload of payloads(`<svg ${namespace}><g undeclared:x="1"/></svg>`)) {
        const result = inspectClipboardPayload({ ...payload, textItems: [...payload.textItems, { type: "text/plain", text: "CCO" }] }, options);
        expect(result).toMatchObject({ kind: "smiles", text: "CCO" });
        expect(result).not.toHaveProperty("fallbackImage");
      }
    });
  });

  it("uses globalThis.DOMParser by default and retains parser line numbers", () => {
    vi.stubGlobal("DOMParser", window.DOMParser);
    try {
      for (const payload of payloads(`<svg ${namespace}>\n<g undeclared:x="1"/></svg>`)) {
        expect(inspectClipboardPayload(payload)).toMatchObject({ kind: "image-refused",
          message: expect.stringMatching(/isn't well-formed XML: line 2, column \d+:.*unbound/i) });
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports the original pasted XML column before namespace insertion", () => {
    const text = "<svg><g></svg>";
    for (const payload of payloads(text)) {
      expect(inspectClipboardPayload(payload, { svgParser: parser })).toMatchObject({ kind: "image-refused",
        message: "Couldn't paste the SVG: it isn't well-formed XML: line 1, column 14: unexpected close tag." });
    }
  });

  it("does not let a comment marker inside an XML declaration hide a DOCTYPE", () => {
    const text = '<?xml version="1.0" encoding="<!--"?><!DOCTYPE svg [<!ENTITY x "expanded">]><!-- --><svg>&x;</svg>';
    const parseFromString = vi.fn(() => { throw new Error("must not parse declarations"); });
    for (const payload of payloads(text)) {
      expect(inspectClipboardPayload(payload, { svgParser: { parseFromString } })).toMatchObject({ kind: "image-refused",
        message: "Couldn't paste the SVG: it contains a document type declaration that isn't allowed." });
    }
    expect(parseFromString).not.toHaveBeenCalled();
  });

  it.each([
    ["Chromium/WebView2", "root", "http://www.w3.org/1999/xhtml"],
    ["WebKit", "nested", "http://www.w3.org/1999/xhtml"],
    ["namespace-free fallback", "nested", ""]
  ])("extracts the error lines from %s parsererror output", (_engine, position, errorNamespace) => {
    const parsed = parser.parseFromString(`<svg ${namespace}/>`, "image/svg+xml");
    const error = parsed.createElementNS(errorNamespace || null, "parsererror");
    // WebKit nests XHTML parsererror in the SVG; Chromium can make it the root.
    error.innerHTML = '<h3>This page contains the following errors:</h3><div style="font-family:monospace;font-size:12px">error on line 7 at column 9: Namespace prefix x for href on use is not defined</div><h3>Below is a rendering of the page up to the first error.</h3>';
    if (position === "root") parsed.replaceChild(error, parsed.documentElement);
    else parsed.documentElement.append(error);
    const parseFromString = vi.fn(() => parsed);
    for (const payload of payloads(`<svg ${namespace}/>`)) {
      expect(inspectClipboardPayload(payload, { svgParser: { parseFromString } })).toMatchObject({ kind: "image-refused",
        message: "Couldn't paste the SVG: it isn't well-formed XML: error on line 7 at column 9: Namespace prefix x for href on use is not defined." });
    }
    expect(parseFromString).toHaveBeenCalledWith(expect.any(String), "image/svg+xml");
  });

  it.each(["<other/>", '<svg xmlns="urn:wrong"/>'])("refuses a parsed root outside the SVG namespace: %s", text => {
    expect(inspectClipboardPayload({ types: ["image/svg+xml"], textItems: [{ type: "image/svg+xml", text }] }, { svgParser: parser }))
      .toMatchObject({ kind: "image-refused", message: expect.stringContaining("the root must be <svg> in the SVG namespace") });
  });

  it("pastes a 25 MiB SVG and 24 nested groups unchanged at main's picture limit", () => {
    const wrapper = '<svg xmlns="http://www.w3.org/2000/svg">' + '<g>'.repeat(24);
    const closing = '</g>'.repeat(24) + '</svg>';
    const text = wrapper + " ".repeat(25 * 1024 * 1024 - wrapper.length - closing.length) + closing;
    const result = inspectClipboardPayload({ types: ["image/svg+xml"], textItems: [{ type: "image/svg+xml", text }] }, { svgParser: null });
    expect(result.kind).toBe("image");
    if (result.kind === "image") expect(result.image.bytesBase64).toBe(Buffer.from(text).toString("base64"));
  }, 10_000);

  it("retains the validation size cap before calling the XML parser", () => {
    const parseFromString = vi.fn(() => { throw new Error("must not parse"); });
    const text = `<svg ${namespace}>${" ".repeat(25 * 1024 * 1024)}</svg>`;
    expect(inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] }, { svgParser: { parseFromString } }))
      .toMatchObject({ kind: "size-refused", message: expect.stringContaining("the limit is 25 MB") });
    expect(parseFromString).not.toHaveBeenCalled();
  }, 60_000);

  it("applies the validation size cap to the namespaced text", () => {
    const parseFromString = vi.fn(() => { throw new Error("must not parse"); });
    const text = `<svg>${" ".repeat(25 * 1024 * 1024 - 11)}</svg>`;
    for (const payload of payloads(text)) {
      expect(inspectClipboardPayload(payload, { svgParser: { parseFromString } }))
        .toMatchObject({ kind: "image-refused", message: "Couldn't paste the SVG: it exceeds the 25 MB picture limit." });
    }
    expect(parseFromString).not.toHaveBeenCalled();
  }, 60_000);

  it.each([
    ['<!DOCTYPE svg [<!ENTITY x "expanded">]>', "a document type declaration"],
    ['<!ENTITY x "expanded">', "an entity declaration"],
    ['<?xml-stylesheet href="external.css"?>', "a processing instruction"]
  ])("refuses declarations before parsing: %s", (declaration, reason) => {
    const parseFromString = vi.fn(() => { throw new Error("must not parse"); });
    const text = declaration.startsWith("<!ENTITY")
      ? `<svg ${namespace}>${declaration}</svg>` : `${declaration}<svg ${namespace}/>`;
    for (const payload of payloads(text)) {
      expect(inspectClipboardPayload(payload, { svgParser: { parseFromString } })).toMatchObject({ kind: "image-refused",
        message: `Couldn't paste the SVG: it contains ${reason} that isn't allowed.` });
    }
    expect(parseFromString).not.toHaveBeenCalled();
  });
});

describe("clipboard byte limits", () => {
  const mb = 1024 * 1024;
  const message = "Couldn't paste: clipboard flavor \"text/plain\" is too large (400.0 MB; the limit is 256 MB).";

  it.each(["text/plain", "public.utf16-plain-text", "public.utf8-plain-text"])(
    "applies the decoded UTF-8 cap to ASCII from %s without large allocations", type => {
      // Native UTF-16 is 400/600 MiB; the adapter receives decoded 200/300 MiB text.
      // A length-only probe exercises admission without constructing either representation.
      for (const size of [200, 300]) {
        const item = { type, text: { length: size * mb } as unknown as string };
        const guarded = guardClipboardPayload({ types: [type], textItems: [item] });
        if (size === 200) {
          expect(guarded.textItems).toEqual([item]);
          expect(guarded.skippedItems).toEqual([]);
        } else {
          expect(guarded.textItems).toEqual([]);
          expect(guarded.skippedItems).toMatchObject([
            { byteLength: 300 * mb, limitBytes: MAX_CLIPBOARD_TEXT_BYTES, reason: "flavor" }
          ]);
          expect(inspectClipboardPayload({ types: [type], textItems: [item] })).toMatchObject({
            kind: "size-refused",
            message: 'Couldn\'t paste: clipboard flavor "text/plain" is too large (300.0 MB; the limit is 256 MB).'
          });
        }
      }
    }
  );

  it.each(["text/rtf", "NeXT TIFF v4.0 pasteboard type", "Apple PNG pasteboard type"])("keeps a 24 MB PNG beside a 50 MB sibling: %s", type => {
    const header = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=", "base64");
    const bytes = Buffer.alloc(24 * mb); header.copy(bytes);
    const image = { type: "image/png" as const, bytesBase64: bytes.toString("base64") };
    const result = guardClipboardPayload({ types: [type, "image/png"], textItems: [{ type, text: "x".repeat(50 * mb) }],
      imageItems: [image] });
    expect(result.imageItems).toEqual([image]);
    expect(result.skippedItems).toEqual([]);
  }, 60_000);

  it.each(["application/x-chemdraft-selection+json", "chemical/x-cdxml", "chemical/x-cdx", "chemical/x-mdl-molfile", "org.opensmiles.smiles"])("refuses oversized chemistry before pictures or prose: %s", type => {
    const bytes = 400 * mb;
    const message = `Couldn't paste: clipboard flavor "${type}" is too large (400.0 MB; the limit is 256 MB).`;
    for (const native of [false, true]) {
      const payload: ClipboardReadPayload = { types: [type, "image/png", "text/plain"],
        textItems: [{ type: "text/plain", text: "ordinary prose" }],
        imageItems: [{ type: "image/png", bytesBase64: "AA==" }] };
      if (native) payload.skippedItems = [{ type, byteLength: bytes, limitBytes: MAX_CLIPBOARD_TEXT_BYTES }];
      else payload.textItems.push({ type, text: { length: bytes } as unknown as string });
      expect(inspectClipboardPayload(payload)).toMatchObject({ kind: "size-refused", message });
    }
  });

  it.each(["<CDXML>", "header\n V2000", '{"kind":"chemdraft-selection"}', "InChI=1S/CH4/h1H4", "CCCCCCCC"])("preserves native chemistry classification for size-skipped generic text: %s", prefix => {
    const text = { length: 400 * mb } as unknown as string;
    expect(inspectClipboardPayload({ types: ["text/plain", "image/png"], textItems: [{ type: "text/plain", text }],
      skippedItems: [{ type: "text/plain", byteLength: 400 * mb, limitBytes: MAX_CLIPBOARD_TEXT_BYTES, chemistry: true }],
      imageItems: [{ type: "image/png", bytesBase64: "AA==" }] })).toMatchObject({ kind: "size-refused",
      message: 'Couldn\'t paste: clipboard flavor "text/plain" is too large (400.0 MB; the limit is 256 MB).' });
  });

  it.each([9, 20])("admits %i MiB chemistry text once despite native text aliases", mbSize => {
    for (const [type, prefix, kind] of [
      ["org.opensmiles.smiles", "CC", "smiles"],
      ["chemical/x-mdl-molfile", "header\n  ChemDraft\n\n  0  0  0  0  0  0  0  0  0  0999 V2000\nM  END\n", "molfile"],
      ["chemical/x-cdxml", "<CDXML>", "cdxml"]
    ]) {
      const text = prefix + "C".repeat(mbSize * mb - prefix.length);
      for (const aliases of [
        ["public.utf8-plain-text", "public.utf16-plain-text", "public.plain-text", "public.text", "NSStringPboardType", "text/plain"],
        ["text/plain"]
      ]) {
        const payload = { types: [type, ...aliases], textItems: [type, ...aliases].map(type => ({ type, text })) };
        const guarded = guardClipboardPayload(payload);
        expect(guarded.skippedItems).toEqual([]);
        expect(guarded.textItems).toEqual([{ type, text }]);
        const result = inspectClipboardPayload(payload);
        expect(result.kind).toBe(kind);
        if ("text" in result) expect(result.text).toBe(text);
      }
    }
  }, 15_000);

  it("accepts a 64 MiB private selection plus 25 MiB PNG and large Office siblings unchanged", () => {
    const selection = { type: "application/x-chemdraft-selection+json", text: '{"kind":"chemdraft-selection","data":"' + "x".repeat(64 * mb - 40) + '"}' };
    const image = { type: "image/png" as const, bytesBase64: "A".repeat(Math.floor(25 * mb / 3) * 4) };
    const rtf = { type: "text/rtf", text: "{\\rtf1 " + "x".repeat(50 * mb) + "}" };
    const payload = { types: [selection.type, image.type, rtf.type], textItems: [selection, rtf], imageItems: [image] };
    const guarded = guardClipboardPayload(payload);
    expect(guarded.skippedItems).toEqual([]);
    expect(guarded.textItems).toEqual(payload.textItems);
    expect(guarded.imageItems).toEqual(payload.imageItems);
  }, 10_000);

  it("keeps malformed-picture errors instead of naming an unrelated skipped sibling", () => {
    expect(inspectClipboardPayload({ types: ["image/svg+xml"], textItems: [{ type: "image/svg+xml", text: "<svg><g></svg>" }],
      skippedItems: [{ type: "text/rtf", byteLength: 50 * mb, limitBytes: MAX_CLIPBOARD_TEXT_BYTES }] }))
      .toMatchObject({ kind: "image-refused", message: expect.stringContaining("isn't well-formed XML") });
  });

  it.each(["public.utf8-plain-text", "public.utf16-plain-text", "text/plain"])("uses the same native and DOM size message for %s", type => {
    expect(inspectClipboardPayload({ types: [type], textItems: [], skippedItems: [{ type, byteLength: 400 * mb, limitBytes: MAX_CLIPBOARD_TEXT_BYTES }] }))
      .toMatchObject({ kind: "size-refused", message });
  });

  it.each(roundingCases)("rounds %i bytes to %s MB with the shared native table", (byteLength, expected) => {
    for (const reason of ["flavor", "total"] as const) {
      const message = clipboardSizeRefusalMessage({ type: "text/plain", byteLength: Number(byteLength),
        limitBytes: reason === "total" ? MAX_CLIPBOARD_BYTES : MAX_CLIPBOARD_TEXT_BYTES, reason });
      expect(message).toContain("(" + expected + " MB");
    }
  });

  it("rounds a skipped flavor's attempted total identically to native messages", () => {
    expect(inspectClipboardPayload({ types: [], textItems: [], skippedItems: [
      { type: "text/rtf", byteLength: 1.25 * mb, limitBytes: MAX_CLIPBOARD_BYTES, reason: "total", totalByteLength: 1024.25 * mb }
    ] })).toMatchObject({ kind: "size-refused", message: "Couldn't paste: the clipboard contents are too large (1024.3 MB in total; the limit is 1024 MB)." });
  });

  it("records DOM total overflow with the same reason, total and message as native metadata", () => {
    const bounded = guardClipboardPayload({ types: ["text/plain", "text/rtf"], textItems: [
      ...Array.from({ length: 4 }, (_, i) => ({ type: "sibling-" + i, text: { length: 255.75 * mb } as unknown as string })),
      { type: "text/rtf", text: { length: 1.25 * mb } as unknown as string }
    ] });
    expect(bounded.skippedItems).toEqual([{ type: "text/rtf", byteLength: 1.25 * mb,
      limitBytes: MAX_CLIPBOARD_BYTES, reason: "total", totalByteLength: 1024.25 * mb }]);
    // No usable representation remains after native decoding fails or a DOM flavor is discarded.
    expect(inspectClipboardPayload({ types: [], textItems: [], skippedItems: bounded.skippedItems }))
      .toMatchObject({ kind: "size-refused", message: "Couldn't paste: the clipboard contents are too large (1024.3 MB in total; the limit is 1024 MB)." });
  });

  it("rejects huge text before normalization, encoding, or inspecting its contents", () => {
    const text = { length: 400 * mb, replace: vi.fn(() => { throw new Error("must not normalize"); }) } as unknown as string;
    expect(inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] }))
      .toMatchObject({ kind: "size-refused", message, warnings: [{ code: "clipboard.too_large", message }] });
    expect(text.replace).not.toHaveBeenCalled();
  });

  it("keeps the exact per-flavor boundary and skips only flavors exceeding the total", () => {
    const items = Array.from({ length: 4 }, (_, i) => ({
      type: "sibling-" + i, text: { length: MAX_CLIPBOARD_TEXT_BYTES } as unknown as string
    }));
    const bounded = guardClipboardPayload({ types: [...items.map(item => item.type), "other"],
      textItems: [...items, { type: "other", text: "b" }] });
    expect(bounded.textItems).toEqual(items);
    expect(bounded.textItems[0]).toBe(items[0]);
    expect(bounded.skippedItems).toEqual([{ type: "other", byteLength: 1, limitBytes: MAX_CLIPBOARD_BYTES, reason: "total", totalByteLength: MAX_CLIPBOARD_BYTES + 1 }]);
  });

  it.each([["é", 2], ["€", 3], ["😀", 4]] as const)(
    "counts UTF-8 bytes for %s without encoding", (unit, bytes) => {
      expect(clipboardTextByteLength(unit.repeat(100))).toBe(100 * bytes);
    }
  );

  it("stops measuring as soon as the first code point exceeds the byte limit", () => {
    const read = vi.spyOn(String.prototype, "charCodeAt");
    expect(clipboardTextByteLength("界".repeat(10), 20)).toBe(21);
    expect(read).toHaveBeenCalledTimes(7);
    read.mockClear();
    expect(clipboardTextByteLength("x".repeat(100), 20)).toBe(100);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it("rejects large base64 images before atob or byte copies, keeping the 25 MB cap", () => {
    const decode = vi.spyOn(globalThis, "atob").mockImplementation(() => { throw new Error("must not decode"); });
    try {
      const bytesBase64 = { length: 40 * mb } as unknown as string;
      expect(inspectClipboardPayload({ types: ["image/png"], textItems: [],
        imageItems: [{ type: "image/png", bytesBase64 }] }))
        .toMatchObject({ kind: "size-refused", message: "Couldn't paste: clipboard flavor \"image/png\" is too large (30.0 MB; the limit is 25 MB)." });
      expect(decode).not.toHaveBeenCalled();
    } finally {
      decode.mockRestore();
    }
  });

  it("shares the total budget between text and decoded image sizes before decoding", () => {
    const image = { type: "image/png" as const, bytesBase64: "A".repeat(32 * mb) }; // 24 MB decoded
    const bounded = guardClipboardPayload({ types: ["text/plain", "image/png"],
      textItems: [{ type: "text/plain", text: { length: 16 * mb } as unknown as string }], imageItems: Array(43).fill(image) });
    expect(bounded.imageItems).toHaveLength(42); // Pictures are admitted first; 42 x 24 MiB plus retained text fills the envelope.
    expect(bounded.skippedItems).toEqual([{ type: "image/png", byteLength: 24 * mb, limitBytes: MAX_CLIPBOARD_BYTES, reason: "total", totalByteLength: 1032 * mb }]);
  }, 60_000);

  it("caps SVG source in text before encoding it as a picture", () => {
    expect(inspectClipboardPayload({ types: ["text/plain"], textItems: [
      { type: "text/plain", text: "<svg>" + " ".repeat(26 * mb) + "</svg>" }
    ] })).toMatchObject({ kind: "size-refused",
      message: "Couldn't paste: clipboard flavor \"text/plain\" is too large (26.0 MB; the limit is 25 MB)." });
  }, 60_000);

  it("preserves native refusal metadata and still accepts smaller alternatives", () => {
    const skippedItems = [{ type: "chemical/x-cdxml", byteLength: 400 * mb, limitBytes: MAX_CLIPBOARD_TEXT_BYTES }];
    expect(inspectClipboardPayload({ types: ["chemical/x-cdxml"], textItems: [], skippedItems }))
      .toMatchObject({ kind: "size-refused", message: message.replace("text/plain", "chemical/x-cdxml") });
    expect(inspectClipboardPayload({ types: ["chemical/x-cdxml", "text/plain"], skippedItems,
      textItems: [{ type: "text/plain", text: "some ordinary prose" }] }))
      .toMatchObject({ kind: "size-refused", message: message.replace("text/plain", "chemical/x-cdxml") });
    expect(inspectClipboardPayload({ types: ["text/plain", "org.opensmiles.smiles"],
      textItems: [{ type: "text/plain", text: { length: MAX_CLIPBOARD_BYTES + 1 } as unknown as string },
        { type: "org.opensmiles.smiles", text: "CCO" }] }))
      .toMatchObject({ kind: "smiles", text: "CCO" });
  });
});

describe("SMILES list candidates", () => {
  it.each([
    ["", []],
    [" \n\t", []],
    ["CCO", ["CCO"]],
    ["CCO\nCCN\nO", ["CCO", "CCN", "O"]],
    ["O water\nCCO ethanol", ["O", "CCO"]],
    ["I like CCO and CCN", ["CCO", "CCN"]],
    ["CCO O\nO water solvent\nwater O", ["CCO"]],
    ["CCO\nc1ccccc1\nCC(=O)O", ["CCO", "c1ccccc1", "CC(=O)O"]],
    ["CCO c1ccccc1", ["CCO", "c1ccccc1"]],
    ["CCO\tCCN;CCCl,CCBr", ["CCO", "CCN", "CCCl", "CCBr"]],
    ["1. CCO\n2. CCN", ["CCO", "CCN"]],
    ["1) CCO\n(2) CCN\n- CCCl\n* CCBr\n• CCC\n# CCCC", ["CCO", "CCN", "CCCl", "CCBr", "CCC", "CCCC"]],
    ["CCO aspirin\nCCN caffeine", ["CCO", "CCN"]],
    ["Add the CO and CS to the flask", ["CO", "CS"]],
    ['"CCO","CCN"', ["CCO", "CCN"]],
    ["'CCO';'CCN'", ["CCO", "CCN"]],
    ['["CCO", "[NH4+]", "[Cl-]"]', ["CCO", "[NH4+]", "[Cl-]"]],
    ["[NH4+].[Cl-] [13CH3][C@H](O)Cl [nH]1cccc1 *CC", ["[NH4+].[Cl-]", "[13CH3][C@H](O)Cl", "[nH]1cccc1", "*CC"]],
    ["InChI=1S/CH4/h1H4", []],
    ["!!! 123 4. CCO", ["CCO"]]
  ])("tokenizes %j without asserting validity", (text, tokens) => {
    expect(smilesListCandidates(text as string).map((candidate) => candidate.token)).toEqual(tokens);
  });

  it("records one-based source positions across list markers, quotes, and line endings", () => {
    expect(smilesListCandidates('  1. "CCO",CCN\r\n\t(2) CCCl\rCCBr')).toEqual([
      { token: "CCO", line: 1, column: 7 },
      { token: "CCN", line: 1, column: 12 },
      { token: "CCCl", line: 2, column: 6 },
      { token: "CCBr", line: 3, column: 1 }
    ]);
  });

  it("counts single-atom rows in the list decision's tokens, without widening the single-paste filter", () => {
    expect(smilesListTokens("CCO\nCCN\nO").map(({ token }) => token)).toEqual(["CCO", "CCN", "O"]);
    expect(smilesListTokens("O water\nCCO ethanol").map(({ token }) => token)).toEqual(["O", "water", "CCO", "ethanol"]);
    expect(smilesListTokens("I like CCO and CCN").map(({ token }) => token)).toEqual(["like", "CCO", "and", "CCN"]);
    for (const token of ["B", "C", "N", "O", "P", "S", "F", "I"]) {
      expect(smilesListCandidates(token)).toEqual([{ token, line: 1, column: 1 }]);
      expect(looksLikeSmiles(token)).toBe(false);
    }
  });

  it("rejects a 200-word English paragraph without parsing its words", () => {
    const sentence = "The chemist measured the solvent before heating the reaction mixture and recorded every observation carefully within the laboratory notebook today.";
    const paragraph = Array.from({ length: 10 }, () => sentence).join(" ");
    expect(paragraph.split(/\s+/)).toHaveLength(200);
    expect(smilesListCandidates(paragraph).length).toBeLessThan(5);
  });
});

describe("looksLikeSmilesStrict", () => {
  it.each([
    "CCO", "c1ccccc1", "C[C@H](F)Cl", "ClCCBr", "[Na+].[Cl-]", "[nH]1cccc1", "O=C(O)c1ccccc1"
  ])("accepts aromatic atoms, Cl/Br, and bracket atoms: %s", (text) => {
    expect(looksLikeSmilesStrict(text)).toBe(true);
  });

  it.each(["the", "and", "reaction", "aspirin", "Caffeine", "hello"])("rejects English: %s", (text) => {
    expect(looksLikeSmilesStrict(text)).toBe(false);
    expect(looksLikeSmiles(text)).toBe(true);
  });

  it.each(["", "C", "123", "CCO CCN", "InChI=1S/CH4/h1H4", "CCO!"])("retains the loose filter's rejections: %s", (text) => {
    expect(looksLikeSmilesStrict(text)).toBe(false);
  });
});

describe("SMILES list decision", () => {
  it.each([
    [{ candidates: 5, parsed: 2, lineCount: 1, parsedFirstTokenLines: 0 }, false],
    [{ candidates: 4, parsed: 2, lineCount: 2, parsedFirstTokenLines: 2 }, true],
    [{ candidates: 3, parsed: 3, lineCount: 1, parsedFirstTokenLines: 1 }, true],
    [{ candidates: 8, parsed: 2, lineCount: 2, parsedFirstTokenLines: 2 }, true],
    [{ candidates: 8, parsed: 2, lineCount: 3, parsedFirstTokenLines: 2 }, false],
    [{ candidates: 1, parsed: 1, lineCount: 1, parsedFirstTokenLines: 1 }, false],
    [{ candidates: 0, parsed: 0, lineCount: 0, parsedFirstTokenLines: 0 }, false]
  ])("decides from %j", (input, expected) => {
    expect(smilesListDecision(input)).toBe(expected);
  });
});

const cyclopropaneV2000 = [
  "ChemDraft test",
  "  ChemDraft",
  "",
  "  3  3  0  0  0  0            999 V2000",
  "    0.0000    1.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "   -0.8660   -0.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "    0.8660   -0.5000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0  0  0  0",
  "  2  3  2  0  0  0  0",
  "  3  1  1  0  0  0  0",
  "M  CHG  1   3   1",
  "M  END"
].join("\n");

const etheneV3000 = [
  "ChemDraft V3000",
  "  ChemDraft",
  "",
  "  0  0  0  0  0  0            999 V3000",
  "M  V30 BEGIN CTAB",
  "M  V30 COUNTS 2 1 0 0 0",
  "M  V30 BEGIN ATOM",
  "M  V30 1 C -0.7500 0.0000 0.0000 0",
  "M  V30 2 C 0.7500 0.0000 0.0000 0 CHG=-1",
  "M  V30 END ATOM",
  "M  V30 BEGIN BOND",
  "M  V30 1 2 1 2",
  "M  V30 END BOND",
  "M  V30 END CTAB",
  "M  END"
].join("\n");

const chemdrawMacClipboardMolfile = lengthPrefixedClipboardMolfile([
  "  ChemDraw06022613552D",
  "  6  5  0  0  0  0  0  0  0  0999 V2000",
  "   -1.7862   -0.2062    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "   -1.0717    0.2062    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "   -0.3572   -0.2062    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "    0.3572    0.2062    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.0717   -0.2062    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.7862    0.2062    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0        0",
  "  2  3  1  0        0",
  "  3  4  1  0        0",
  "  4  5  1  0        0",
  "  5  6  1  0        0",
  "M  END"
]);

const chemdrawMacClipboardRxnfile = lengthPrefixedClipboardMolfile([
  "$RXN",
  "      ChemDraw 0602202615382D",
  "  1  1",
  "$MOL",
  "  ChemDraw06022615382D",
  "  2  1  0  0  0  0            999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5600    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0        0",
  "M  END",
  "$MOL",
  "  ChemDraw06022615382D",
  "  2  1  0  0  0  0            999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5600    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  2  0        0",
  "M  END"
]);

describe("clipboard-adapter", () => {
  it("detects and parses V2000 molfile text", () => {
    expect(detectMolfileFormat(cyclopropaneV2000)).toBe("molfile-v2000");

    const graph = parseMolfileGraph(cyclopropaneV2000);

    expect(graph.format).toBe("molfile-v2000");
    expect(graph.atoms).toHaveLength(3);
    expect(graph.bonds).toEqual([
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
      { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "double" },
      { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_001", order: "single" }
    ]);
    expect(graph.atoms[2]).toMatchObject({ element: "N", formalCharge: 1 });
  });

  it("preserves V2000 wedge/hash bond stereo as bondStyle", () => {
    const wedgeHashV2000 = [
      "ChemDraft stereo",
      "  ChemDraft",
      "",
      "  4  3  0  0  1  0            999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.0000    0.0000    0.0000 F   0  0  0  0  0  0  0  0  0  0  0  0",
      "   -0.5000    0.8660    0.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0",
      "   -0.5000   -0.8660    0.0000 Br  0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  1  0  0  0",
      "  1  3  1  6  0  0  0",
      "  1  4  1  0  0  0  0",
      "M  END"
    ].join("\n");

    const graph = parseMolfileGraph(wedgeHashV2000);

    expect(graph.bonds[0]).toMatchObject({ order: "single", bondStyle: "wedge" });
    expect(graph.bonds[1]).toMatchObject({ order: "single", bondStyle: "hashed" });
    expect(graph.bonds[2].bondStyle).toBeUndefined();
  });

  it("parses a nonstandard V2000 coordination type 9 as a dashed single bond and warns", () => {
    const dativeV2000 = [
      "ChemDraft dative",
      "  ChemDraft",
      "",
      "  2  1  0  0  0  0            999 V2000",
      "    0.0000    0.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.5000    0.0000    0.0000 Zn  0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  9  0  0  0  0",
      "M  END"
    ].join("\n");

    const graph = parseMolfileGraph(dativeV2000);

    expect(graph.bonds).toEqual([
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", bondStyle: "dashed" }
    ]);
    expect(graph.warnings).toEqual([
      {
        code: "clipboard.v2000_coordination_bond",
        message: "V2000 bond 1 uses coordination type 9; read as a dative (dashed) single bond."
      }
    ]);
  });

  it("keeps ordinary and query V2000 bond order codes unchanged", () => {
    const orderCodesV2000 = [
      "ChemDraft bond orders",
      "  ChemDraft",
      "",
      "  6  5  0  0  0  0            999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    2.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    3.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    4.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    5.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "  2  3  2  0  0  0  0",
      "  3  4  3  0  0  0  0",
      "  4  5  4  0  0  0  0",
      "  5  6  8  0  0  0  0",
      "M  END"
    ].join("\n");

    const graph = parseMolfileGraph(orderCodesV2000);

    expect(graph.bonds.map((bond) => bond.order)).toEqual(["single", "double", "triple", "aromatic", "unknown"]);
    expect(graph.bonds.every((bond) => bond.bondStyle === undefined)).toBe(true);
    expect(graph.warnings).toEqual([]);
  });

  it("treats atom-block charges as zero once any M CHG line is present (V2000 spec)", () => {
    // Atom 1 carries a legacy atom-block charge (code 3 = +1); atom 2 is named in M CHG.
    // Per spec the presence of any M CHG line voids ALL atom-block charges, so atom 1 must
    // import as neutral rather than a phantom +1.
    const lines = [
      "ChemDraft charge",
      "  ChemDraft",
      "",
      "  2  1  0  0  0  0            999 V2000",
      "    0.0000    0.0000    0.0000 N   0  3  0  0  0  0  0  0  0  0  0  0",
      "    1.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0"
    ];
    // Without an M CHG line, the atom-block charge IS honored (+1 on atom 1).
    const withoutChg = parseMolfileGraph([...lines, "M  END"].join("\n"));
    expect(withoutChg.atoms[0].formalCharge).toBe(1);

    // With an M CHG line (atom 2 only), atom 1's atom-block charge is discarded.
    const withChg = parseMolfileGraph([...lines, "M  CHG  1   2  -1", "M  END"].join("\n"));
    expect(withChg.atoms[0].formalCharge).toBe(0);
    expect(withChg.atoms[1].formalCharge).toBe(-1);
  });

  it.each<[string, (() => string), string]>([
    ["atom-row charge code 8", () => cyclopropaneV2000.replace("N   0  0", `N   0${"8".padStart(3)}`),
      'MOL paste refused: V2000 atom 3 (N) has atom-row charge code "8"; the code must be between 0 and 7.'],
    ["atom-row charge code -1", () => cyclopropaneV2000.replace("N   0  0", `N   0${"-1".padStart(3)}`),
      'MOL paste refused: V2000 atom 3 (N) has atom-row charge code "-1"; the code must be between 0 and 7.'],
    ["M  CHG count nope", () => cyclopropaneV2000.replace("M  CHG  1   3   1", "M  CHG  nope   3   1"),
      'MOL paste refused: V2000 M  CHG entry count "nope" is invalid; atom charges cannot be read.'],
    ["M  CHG charge 1.5", () => cyclopropaneV2000.replace("M  CHG  1   3   1", "M  CHG  1   3 1.5"),
      'MOL paste refused: V2000 atom 3 has M  CHG charge "1.5"; the charge must be an integer.'],
    ["atom-row charge 1.5", () => cyclopropaneV2000.replace("N   0  0", "N   01.5"),
      'MOL paste refused: V2000 atom 3 (N) has atom-row charge "1.5"; the charge must be an integer.'],
    ["V3000 CHG=1.5", () => etheneV3000.replace("CHG=-1", "CHG=1.5"),
      "MOL paste refused: V3000 atom 2 (C) has CHG=1.5; the charge must be an integer."]
  ])("refuses a malformed charge with the atom and value instead of guessing: %s", { fails: releaseReaderRun }, (_label, input, message) => {
    const { parseMolfileGraph } = outsideReaderUnderTest;
    expect(() => parseMolfileGraph(input())).toThrow(message);
  });

  it("keeps valid integer charges and the declared graph unchanged", () => {
    const { parseMolfileGraph } = outsideReaderUnderTest;
    const v2000 = parseMolfileGraph(cyclopropaneV2000);
    expect(v2000.atoms.map((atom) => atom.formalCharge)).toEqual([0, 0, 1]);
    expect(v2000.atoms).toHaveLength(3);
    expect(v2000.bonds).toHaveLength(3);
    const v3000 = parseMolfileGraph(etheneV3000);
    expect(v3000.atoms.map((atom) => atom.formalCharge)).toEqual([0, -1]);
    expect(v3000.atoms).toHaveLength(2);
    expect(v3000.bonds).toHaveLength(1);
  });

  it("parses V2000 columns even when coordinates abut (≥100 magnitude)", () => {
    // Two coordinates at magnitude ≥100 fill their 10-char columns with no separator
    // ("-123.4567-123.4567"); a whitespace split would read them as one token.
    const abutting = [
      "ChemDraft wide",
      "  ChemDraft",
      "",
      "  2  1  0  0  0  0            999 V2000",
      " -123.4567 -123.4567    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      " -123.4567  123.4567    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "M  END"
    ].join("\n");

    const graph = parseMolfileGraph(abutting);

    expect(graph.atoms[0]).toMatchObject({ x: -123.4567, y: -123.4567, element: "C" });
    expect(graph.atoms[1]).toMatchObject({ x: -123.4567, y: 123.4567, element: "O" });
  });

  it("detects and parses V3000 molfile text", () => {
    expect(detectMolfileFormat(etheneV3000)).toBe("molfile-v3000");

    const graph = parseMolfileGraph(etheneV3000);

    expect(graph.format).toBe("molfile-v3000");
    expect(graph.atoms).toHaveLength(2);
    expect(graph.atoms[1]).toMatchObject({ id: "atom_002", element: "C", formalCharge: -1 });
    expect(graph.bonds).toEqual([
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "double" }
    ]);
  });

  it("parses a V3000 coordination bond (type 9) as a dashed single bond", () => {
    // ChemDraft's own V3000 writer emits dative bonds as type 9; reading one back must restore
    // the native representation (single order + dashed display style), not an "unknown" order.
    const dativeV3000 = [
      "ChemDraft V3000",
      "  ChemDraft",
      "",
      "  0  0  0  0  0  0            999 V3000",
      "M  V30 BEGIN CTAB",
      "M  V30 COUNTS 3 2 0 0 0",
      "M  V30 BEGIN ATOM",
      "M  V30 1 Zn 0.0000 0.0000 0.0000 0",
      "M  V30 2 C 1.5000 0.0000 0.0000 0",
      "M  V30 3 C 2.2500 -1.2990 0.0000 0",
      "M  V30 END ATOM",
      "M  V30 BEGIN BOND",
      "M  V30 1 9 1 2",
      "M  V30 2 1 2 3",
      "M  V30 END BOND",
      "M  V30 END CTAB",
      "M  END"
    ].join("\n");

    const graph = parseMolfileGraph(dativeV3000);

    expect(graph.bonds).toEqual([
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", bondStyle: "dashed" },
      { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" }
    ]);
  });

  it("prioritizes molecule payloads before plain text", () => {
    const detected = inspectClipboardPayload({
      types: ["public.utf8-plain-text"],
      textItems: [{ type: "public.utf8-plain-text", text: cyclopropaneV2000 }]
    });

    expect(detected).toMatchObject({
      kind: "molfile",
      format: "molfile-v2000"
    });
  });

  describe("MOL text from rich-text clipboards", () => {
    const radicalMol = [
      "Rich text radical",
      "  ChemDraft",
      "",
      "  2  1  0  0  0  0            999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "M  RAD  1   2   2",
      "M  END"
    ].join("\n");
    const chargedIsotopeMol = [
      "Rich text charge and isotope",
      "  ChemDraft",
      "",
      "  2  1  0  0  1  0            999 V2000",
      "    0.0000    0.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "M  CHG  1   1   1",
      "M  ISO  1   2  13",
      "M  END"
    ].join("\n");
    const wedgedMol = [
      "Rich text stereo",
      "  ChemDraft",
      "",
      "  4  3  0  0  1  0            999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.0000    0.0000    0.0000 F   0  0  0  0  0  0  0  0  0  0  0  0",
      "   -0.5000    0.8660    0.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0",
      "   -0.5000   -0.8660    0.0000 Br  0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  1  0  0  0",
      "  1  3  1  6  0  0  0",
      "  1  4  1  0  0  0  0",
      "M  END"
    ].join("\n");

    function richTextPayload(mol: string, markupType: string, lineBreak = "\n"): ClipboardReadPayload {
      const markup = /html/i.test(markupType)
        ? `<html><body><pre>${mol}</pre></body></html>`
        : `{\\rtf1\\ansi\n${mol.replace(/\n/g, "\\\n")}\\\n}`;
      return {
        types: [markupType, "public.utf8-plain-text"],
        textItems: [{ type: markupType, text: markup }, { type: "public.utf8-plain-text", text: mol.replace(/\n/g, lineBreak) }]
      };
    }

    function expectRichTextGraph(mol: string, lineBreak?: string): void {
      const expected = parseMolfileGraph(mol);
      for (const markupType of ["public.rtf", "public.html"]) {
        const detected = inspectClipboardPayload(richTextPayload(mol, markupType, lineBreak));
        expect(detected, markupType).toMatchObject({ kind: "molfile", sourceType: "public.utf8-plain-text" });
        if (detected.kind === "molfile") expect(parseMolfileGraph(detected.text), markupType).toEqual(expected);
      }
    }

    it.each([
      ["radical", radicalMol],
      ["charge and isotope", chargedIsotopeMol],
      ["wedge and hash stereo", wedgedMol]
    ])("keeps every atom and chemical property of the %s MOL through RTF and HTML flavours", (_name, mol) => {
      expectRichTextGraph(mol);
    });

    it("accepts the same rich-text MOL with CRLF line endings", () => {
      expectRichTextGraph(radicalMol, "\r\n");
    });

    it.each([
      "text/richtext", "TEXT/RICHTEXT;charset=UTF-8", "text/rtf", "application/rtf", "application/x-rtf",
      "public.rtf", "com.apple.flat-rtfd", "com.apple.rtfd", "text/html", "public.html",
      "text/markdown", "TEXT/X-MARKDOWN;charset=UTF-8"
    ])("prefers plain MOL text with %s listed first", markupType => {
      const detected = inspectClipboardPayload(richTextPayload(radicalMol, markupType));
      expect(detected).toMatchObject({ kind: "molfile", sourceType: "public.utf8-plain-text", text: radicalMol });
    });

    it.each(["bold", "blank lines"])("prefers Writer's plain V3000 MOL over Markdown with %s", style => {
      const mol = [
        "Writer V3000",
        "  ChemDraft",
        "",
        "  0  0  0  0  0  0            999 V3000",
        "M  V30 BEGIN CTAB",
        "M  V30 COUNTS 2 1 0 0 0",
        "M  V30 BEGIN ATOM",
        "M  V30 1 C -0.7500 0.0000 0.0000 0",
        "M  V30 2 C 0.7500 0.0000 0.0000 0 CHG=-1 MASS=13 RAD=2",
        "M  V30 END ATOM",
        "M  V30 BEGIN BOND",
        "M  V30 1 1 1 2 CFG=1",
        "M  V30 END BOND",
        "M  V30 END CTAB",
        "M  END"
      ].join("\n");
      const markdown = style === "bold"
        ? mol.split("\n").map(line => `**${line}**`).join("\n")
        : mol.replace(/\n/g, "\n\n");
      const types = ["text/markdown", "text/html", "text/rtf", "text/plain"];
      const detected = inspectClipboardPayload({
        types,
        textItems: [
          { type: "text/markdown", text: markdown },
          { type: "text/html", text: `<pre>${mol}</pre>` },
          { type: "text/rtf", text: `{\\rtf1\\ansi\n${mol.replace(/\n/g, "\\\n")}\\\n}` },
          { type: "text/plain", text: mol }
        ]
      });

      expect(detected).toMatchObject({ kind: "molfile", sourceType: "text/plain", text: mol });
    });

    it("retains a MOL that exists only in markup", () => {
      expect(inspectClipboardPayload({ types: ["public.rtf"], textItems: [{ type: "public.rtf", text: radicalMol }] }))
        .toMatchObject({ kind: "molfile", sourceType: "public.rtf", text: radicalMol });
    });

    it("retains a MOL that exists only in Markdown", () => {
      expect(inspectClipboardPayload({ types: ["text/markdown"], textItems: [{ type: "text/markdown", text: radicalMol }] }))
        .toMatchObject({ kind: "molfile", sourceType: "text/markdown", text: radicalMol });
    });

    it("preserves U+2028 inside a V3000 row instead of folding it into another record", () => {
      const text = etheneV3000.replace(" CHG=-1", " CHG=-1\u2028MASS=13");
      const detected = inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] });
      expect(detected).toMatchObject({ kind: "molfile", sourceType: "text/plain", text });
    });

    it("keeps explicit chemistry flavours ahead of markup MOL text", () => {
      const detected = inspectClipboardPayload({
        types: ["public.html", "text/plain", "chemical/x-mdl-molfile"],
        textItems: [
          { type: "public.html", text: radicalMol },
          { type: "text/plain", text: "ordinary prose" },
          { type: "chemical/x-mdl-molfile", text: chargedIsotopeMol }
        ]
      });
      expect(detected).toMatchObject({ kind: "molfile", sourceType: "chemical/x-mdl-molfile", text: chargedIsotopeMol });
    });
  });

  it("decodes ChemDraw Mac length-prefixed MOL clipboard text", () => {
    expect(detectMolfileFormat(chemdrawMacClipboardMolfile)).toBe("molfile-v2000");

    const graph = parseMolfileGraph(chemdrawMacClipboardMolfile);

    expect(graph.atoms.map((atom) => atom.element)).toEqual(["C", "C", "O", "O", "C", "C"]);
    expect(graph.bonds).toHaveLength(5);
  });

  it("prefers ChemDraw Mac MOL text over PDF, CDX, and SMILES sidecar types", () => {
    const detected = inspectClipboardPayload({
      types: [
        "com.adobe.pdf",
        "com.revvity.chemdraw.cdx-clipboard",
        "com.mdli.molfile",
        "org.opensmiles.smiles"
      ],
      textItems: [
        { type: "com.mdli.molfile", text: chemdrawMacClipboardMolfile },
        { type: "org.opensmiles.smiles", text: "CCOOCC\0" }
      ]
    });

    expect(detected).toMatchObject({
      kind: "molfile",
      format: "molfile-v2000",
      sourceType: "com.mdli.molfile"
    });
    expect(detected.kind === "molfile" ? detected.text.split("\n") : []).toHaveLength(14);
  });

  it("detects ChemDraw Mac RXN wrappers before MOL and extracts embedded MOL blocks", () => {
    const { extractRxnMolfileBlocks } = outsideReaderUnderTest;
    expect(detectMolfileFormat(chemdrawMacClipboardRxnfile)).toBeUndefined();

    const detected = inspectClipboardPayload({
      types: [
        "com.adobe.pdf",
        "com.revvity.chemdraw.cdx-clipboard",
        "com.mdli.molfile",
        "org.opensmiles.smiles"
      ],
      textItems: [
        { type: "com.mdli.molfile", text: chemdrawMacClipboardRxnfile },
        { type: "org.opensmiles.smiles", text: "CCO.CC\0" }
      ]
    });
    const blocks = extractRxnMolfileBlocks(detected.kind === "rxnfile" ? detected.text : "");

    expect(detected).toMatchObject({
      kind: "rxnfile",
      sourceType: "com.mdli.molfile"
    });
    expect(blocks).toHaveLength(2);
    expect(blocks.map((block) => block.format)).toEqual(["molfile-v2000", "molfile-v2000"]);
    expect(parseMolfileGraph(blocks[0].text).atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
    expect(parseMolfileGraph(blocks[1].text).bonds[0]?.order).toBe("double");
  });

  it("classifies ordinary text as editable plain text", () => {
    const detected = inspectClipboardPayload({
      types: ["public.utf8-plain-text"],
      textItems: [{ type: "public.utf8-plain-text", text: "reaction conditions: rt, 1 h" }]
    });

    expect(detected).toMatchObject({
      kind: "plain-text",
      text: "reaction conditions: rt, 1 h"
    });
  });

  it("pastes complete SVG documents in plain-text flavors as pictures, never text", () => {
    for (const text of [
      "<svg/>",
      '<?xml version="1.0"?><!-- prolog --><svg></svg>',
      '<s:svg xmlns:s="http://www.w3.org/2000/svg"/>',
      '<s:svg width="1" xmlns:s="http://www.w3.org/2000/svg"><s:g><s:path d="M0 0"/></s:g></s:svg>',
      '<svg><!-- </svg> --><![CDATA[</svg>]]></svg>',
      '<svg title="a > b"><g/></svg><!-- after -->',
      " \uFEFF <?xml version=\"1.0\"?>\n<!-- comment -->\n<svg class=\"spectrum\"></svg>",
      "<!-- before --><svg xmlns=\"http://www.w3.org/2000/svg\"/>"
    ]) {
      const result = inspectClipboardPayload({
        types: ["public.utf8-plain-text"],
        textItems: [{ type: "public.utf8-plain-text", text }]
      });
      expect(result).toMatchObject({ kind: "image", sourceType: "public.utf8-plain-text", image: { type: "image/svg+xml" } });
      const expected = text.includes('xmlns="') ? text : text.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
      if (result.kind === "image") expect(Buffer.from(result.image.bytesBase64, "base64").toString("utf8")).toBe(expected);
    }
  });

  it("reports the sanitizer refusal for SVG outside the picture reader's supported prologs", () => {
    const text = '<!DOCTYPE svg [<!-- ] > [ --><!ENTITY x "unused">]><svg/>';
    expect(inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] }))
      .toMatchObject({ kind: "image-refused", message: "Couldn't paste the SVG: it contains a document type declaration that isn't allowed." });
  });

  it("keeps text mentioning SVG and other root elements as plain text", () => {
    for (const text of [
      "This mentions <svg in a sentence", "<svgish/>", "<!-- comment --><other><svg/></other>",
      '<?xml version="1.0"?><?unfinished <svg/>', '<!DOCTYPE svg [<svg/>'
    ]) {
      expect(inspectClipboardPayload({
        types: ["text/plain"], textItems: [{ type: "text/plain", text }]
      })).toMatchObject({ kind: "plain-text", text });
    }
  });

  it("refuses malformed, over-nested and oversized SVG source instead of pasting it as text", () => {
    for (const text of [
      "<svg ", "<svg>", "<svg title=", "<svg><g/></other>", "<svg><g></svg>",
      "<svg/ trailing>", "<svg/><other/>", "<svg/> trailing text", "<svg><!-- </svg>",
      '<svg xmlns="https://example.invalid"/>', '<s:svg/>',
      '<s:svg xmlns="http://www.w3.org/2000/svg"/>',
      '<s:svg xmlns:s="https://example.invalid"/>',
      '<s:svg xmlns:s="http://www.w3.org/2000/svg"></svg>',
      "<svg>" + "<g>".repeat(257) + "</g>".repeat(257) + "</svg>",
      "<svg>" + "x".repeat(25 * 1024 * 1024) + "</svg>"
    ]) {
      expect(inspectClipboardPayload({
        types: ["text/plain"], textItems: [{ type: "text/plain", text }]
      })).toMatchObject(Buffer.byteLength(text) > 25 * 1024 * 1024
        ? { kind: "size-refused", message: expect.stringContaining("the limit is 25 MB") }
        : { kind: "image-refused", message: expect.stringContaining("Couldn't paste the SVG:") });
    }
  }, 60_000);

  it("keeps the stricter SVG validation limits for image flavors too", () => {
    for (const text of [
      '<svg xmlns="https://example.invalid"/>', '<s:svg/>', '<svg><g></svg>',
      "<svg>" + "<g>".repeat(257) + "</g>".repeat(257) + "</svg>",
      "<svg>" + "x".repeat(25 * 1024 * 1024) + "</svg>"
    ]) {
      expect(inspectClipboardPayload({ types: ["image/svg+xml"], textItems: [],
        imageItems: [{ type: "image/svg+xml", bytesBase64: Buffer.from(text).toString("base64") }] }))
        .toMatchObject(Buffer.byteLength(text) > 25 * 1024 * 1024
        ? { kind: "size-refused", message: expect.stringContaining("the limit is 25 MB") }
        : { kind: "image-refused", message: expect.stringContaining("Couldn't paste the SVG:") });
    }
  }, 60_000);

  it.each([
    ["<svg", "it isn't well-formed XML: invalid or incomplete markup."],
    ["<svg><g></svg>", "it isn't well-formed XML: mismatched closing tag </svg>; expected </g>."],
    ["<svg>unescaped & text</svg>", "it isn't well-formed XML: invalid or incomplete markup."],
    ["<svg>&unknown;</svg>", "it isn't well-formed XML: invalid or incomplete markup."],
    ["<svg>&#0;</svg>", "it isn't well-formed XML: invalid or incomplete markup."],
    ['<svg width="1" width="2"/>', "it isn't well-formed XML: duplicate attribute 'width'."],
    ["<svg><script>alert(1)</script></svg>", "it contains a <script> element that isn't allowed."],
    ["<svg><foreignObject/></svg>", "it contains a <foreignObject> element that isn't allowed."],
    ['<svg onload="alert(1)"/>', "it contains an event handler (onload) that isn't allowed."],
    ['<svg><image href="https://example.invalid/image.png"/></svg>', "it contains external links or embedded objects, which aren't allowed."],
    ['<svg><image href="data:image/png;base64,AA=="/></svg>', "it contains external links or embedded objects, which aren't allowed."],
    ['<svg><use href="&#106;avascript:alert(1)"/></svg>', "it contains external links or embedded objects, which aren't allowed."],
    ['<svg><path fill="url(https://example.invalid/paint)"/></svg>', "it contains external links or active content in styles, which isn't allowed."],
    ['<svg><style>@import "https://example.invalid/style.css";</style></svg>', "it contains external links or active content in styles, which isn't allowed."],
    ['<svg><style><![CDATA[path { fill: url(https://example.invalid/paint); }]]></style></svg>', "it contains external links or active content in styles, which isn't allowed."],
    ['<svg><style><![CDATA[@im]]>port "https://example.invalid/style.css";</style></svg>', "it contains external links or active content in styles, which isn't allowed."],
    ['<?xml-stylesheet href="spectrum.css"?><svg/>', "it contains a processing instruction that isn't allowed."],
    ['<!DOCTYPE svg SYSTEM "unused.dtd"><svg/>', "it contains a document type declaration that isn't allowed."]
  ])("refuses SVG with its specific validation reason: %s", (text, reason) => {
    for (const type of ["text/plain", "public.utf8-plain-text", "image/svg+xml", "public.svg-image"]) {
      expect(inspectClipboardPayload({ types: [type], textItems: [{ type, text }] }))
        .toMatchObject({ kind: "image-refused", message: `Couldn't paste the SVG: ${reason}` });
    }
    expect(inspectClipboardPayload({ types: ["image/svg+xml"], textItems: [], imageItems: [
      { type: "image/svg+xml", bytesBase64: Buffer.from(text).toString("base64") }
    ] })).toMatchObject({ kind: "image-refused", message: `Couldn't paste the SVG: ${reason}` });
  });

  it("accepts static SVG styles, local references and escaped labels without rewriting the picture", () => {
    const text = '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="paint"><stop offset="0"/></linearGradient></defs><style>path { fill: url(#paint); }</style><path fill="url(#paint)"/><text>δ &amp; Δ</text><!-- <script/> --></svg>';
    const result = inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] });
    expect(result.kind).toBe("image");
    if (result.kind === "image") expect(Buffer.from(result.image.bytesBase64, "base64").toString("utf8")).toBe(text);
  });

  it("prefers chemistry flavors over SVG source", () => {
    for (const [type, text, kind] of [
      ["chemical/x-daylight-smiles", "CCO", "smiles"],
      ["text/plain", cyclopropaneV2000, "molfile"],
      ["text/plain", "<CDXML><page /></CDXML>", "cdxml"]
    ]) {
      expect(inspectClipboardPayload({
        types: ["text/plain", type],
        textItems: [{ type: "text/plain", text: "<svg/>" }, { type, text }]
      }).kind).toBe(kind);
    }
  });

  it("classifies picture paste with chemistry before images and images before prose", () => {
    const png = { type: "image/png" as const, bytesBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=", pixelWidth: 200, pixelHeight: 100 };
    const svg = { type: "image/svg+xml" as const, bytesBase64: "PHN2Zy8+" };
    const cases = [
      { textItems: [{ type: "chemical/x-daylight-smiles", text: "CCO" }], imageItems: [png], kind: "smiles" },
      { textItems: [{ type: "text/plain", text: "CCO" }], imageItems: [png], kind: "smiles" },
      { textItems: [{ type: "text/plain", text: "reaction conditions: rt, 1 h" }], imageItems: [png], kind: "image", type: "image/png" },
      { textItems: [{ type: "text/plain", text: "<svg/>" }], imageItems: [png], kind: "image", type: "image/png" },
      { textItems: [{ type: "text/plain", text: "<svg/>" }], kind: "image", type: "image/svg+xml" },
      { textItems: [], imageItems: [svg, png], kind: "image", type: "image/png" },
      { textItems: [], imageItems: [svg], kind: "image", type: "image/svg+xml" },
      { textItems: [], imageItems: [png], kind: "image", type: "image/png" },
      { textItems: [{ type: "text/plain", text: cyclopropaneV2000 }], imageItems: [png], kind: "molfile" },
      { textItems: [{ type: "text/plain", text: "<CDXML><page /></CDXML>" }], imageItems: [png], kind: "cdxml" },
      { textItems: [{ type: "text/plain", text: "InChI=1S/CH4/h1H4" }], imageItems: [png], kind: "inchi" },
      { textItems: [], types: ["com.cambridgesoft.ChemDraw.CDX"], imageItems: [png], kind: "cdx" },
      { textItems: [], types: ["chemical/x-cdxml", "image/png"], imageItems: [png], kind: "cdxml" },
      { textItems: [], types: ["chemical/x-mdl-molfile", "image/png"], imageItems: [png], kind: "vector-only" },
      { textItems: [], kind: "empty" }
    ];
    for (const entry of cases) {
      const result = inspectClipboardPayload({ types: [], ...entry });
      expect(result.kind, JSON.stringify(entry)).toBe(entry.kind);
      if ("type" in entry) expect(result).toMatchObject({ image: { type: entry.type } });
    }
  });

  it("lets readable chemistry win while unreadable advertised chemistry suppresses pictures", () => {
    const png = { type: "image/png" as const, bytesBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=" };
    const molfileTypes = ["chemical/x-mdl-molfile", "text/plain", "image/png"];
    expect(inspectClipboardPayload({ types: molfileTypes,
      textItems: [{ type: "text/plain", text: "CCO" }], imageItems: [png] }).kind).toBe("smiles");

    const cdxml = { types: ["chemical/x-cdxml", "image/png"], textItems: [] };
    expect(inspectClipboardPayload({ ...cdxml, imageItems: [png] })).toEqual(inspectClipboardPayload(cdxml));
    expect(inspectClipboardPayload({ ...cdxml, imageItems: [png] }).kind).not.toBe("image");

    const prose = { types: molfileTypes, textItems: [{ type: "text/plain", text: "reaction conditions: rt, 1 h" }] };
    expect(inspectClipboardPayload({ ...prose, imageItems: [png] })).toEqual(inspectClipboardPayload(prose));
    expect(inspectClipboardPayload({ ...prose, skippedImageItems: [{ type: "image/png", byteLength: 1, reason: "unreadable" }] }))
      .toEqual(inspectClipboardPayload(prose));
    expect(inspectClipboardPayload({ types: ["text/plain", "image/png"], textItems: prose.textItems, imageItems: [png] }).kind).toBe("image");
  });

  it("refuses invalid and oversized PNG clipboard images", () => {
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=", "base64");
    const inspect = (data: Buffer) => inspectClipboardPayload({ types: ["image/png"], textItems: [],
      imageItems: [{ type: "image/png", bytesBase64: data.toString("base64") }] });
    expect(inspect(bytes.subarray(0, 33))).toMatchObject({ kind: "image-refused", message: "Couldn't paste the picture: the PNG has no image data." });
    bytes.writeUInt32BE(40000, 16);
    bytes.writeUInt32BE(20000, 20);
    expect(inspect(bytes)).toMatchObject({ kind: "image-refused", message: "Couldn't paste the picture: it is 40000 x 20000 pixels; the limit is 16384 pixels on a side." });
  });

  it("applies the unreadable advertised chemistry guard to SVG-source text", () => {
    for (const type of ["chemical/x-cdxml", "com.cambridgesoft.ChemDraw.CDX", "chemical/x-mdl-molfile", "org.opensmiles.smiles"]) {
      const detected = inspectClipboardPayload({ types: [type, "text/plain"],
        textItems: [{ type: "text/plain", text: "<svg/>" }] });
      expect(detected.kind).not.toBe("image");
      expect(detected.kind).not.toBe("plain-text");
      expect(detected.kind).not.toBe("image-refused");
    }
    expect(inspectClipboardPayload({ types: ["chemical/x-mdl-molfile", "text/plain"], textItems: [
      { type: "text/plain", text: "<svg/>" }, { type: "org.opensmiles.smiles", text: "CCO" }
    ] })).toMatchObject({ kind: "smiles", text: "CCO" });
  });

  it("preserves readable chemistry and prose despite an unreadable advertised CDXML flavor", () => {
    const image = { type: "image/svg+xml" as const, bytesBase64: "PHN2Zy8+" };
    const types = ["chemical/x-cdxml", "text/plain"];
    expect(inspectClipboardPayload({ types, textItems: [{ type: "text/plain", text: "CCO" }], imageItems: [image] }))
      .toMatchObject({ kind: "smiles", text: "CCO" });
    for (const imageItems of [undefined, [image]]) {
      expect(inspectClipboardPayload({ types, imageItems,
        textItems: [{ type: "text/plain", text: "reaction conditions: rt, 1 h" }] }))
        .toMatchObject({ kind: "plain-text", text: "reaction conditions: rt, 1 h" });
    }
  });

  it("retains a fallback picture for heuristic SMILES candidates without asserting parse success", () => {
    const png = { type: "image/png" as const, bytesBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=" };
    const svg = { type: "image/svg+xml" as const, bytesBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64") };
    for (const image of [png, svg]) {
      const result = inspectClipboardPayload({ types: ["text/plain", image.type], imageItems: [svg, image],
        textItems: [{ type: "text/plain", text: "PNG" }] });
      expect(result).toMatchObject({ kind: "smiles", text: "PNG", fallbackImage: image });
    }
    const svgTextResult = inspectClipboardPayload({ types: ["text/plain"], textItems: [
      { type: "text/plain", text: "PNG" }, { type: "image/svg+xml", text: "<svg/>" }
    ] });
    expect(svgTextResult).toMatchObject({ kind: "smiles", fallbackImage: { ...svg, pixelWidth: 300, pixelHeight: 150 } });
    for (const payload of [
      { types: ["chemical/x-cdxml"], textItems: [{ type: "text/plain", text: "PNG" }], imageItems: [png] },
      { types: ["org.opensmiles.smiles"], textItems: [{ type: "org.opensmiles.smiles", text: "CCO" }], imageItems: [png] }
    ]) {
      expect(inspectClipboardPayload(payload)).not.toHaveProperty("fallbackImage");
    }
  });

  it("chooses supported SMILES-list candidates before pictures and retains the fallback", () => {
    const image = { type: "image/svg+xml" as const, bytesBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64") };
    for (const text of ["CCO\nCCN", "CCO CCN", "1. CCO\n2. CCN", "CCO ethanol\nCCN ethylamine",
      '["CCO","CCN"]', '"CCO","CCN"', "CCO;CCN", "CCO,CCN"]) {
      expect(inspectClipboardPayload({ types: ["text/plain"], imageItems: [image],
        textItems: [{ type: "text/plain", text }] }))
        .toMatchObject({ kind: "plain-text", text, fallbackImage: image });
    }
    expect(inspectClipboardPayload({ types: ["text/plain"], imageItems: [image],
      textItems: [{ type: "text/plain", text: "Add the CO and CS to the flask" }] }).kind).toBe("image");
  });

  it("orders every heuristic chemistry candidate by text flavor, with singles before lists", () => {
    const image = { type: "image/png" as const, bytesBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=" };
    for (const text of ["PNG PNG", "CCO CCN", '["CCN","CCC"]']) {
      expect(inspectClipboardPayload({ types: ["image/png", "text/plain", "public.utf8-plain-text"],
        imageItems: [image], textItems: [
          { type: "text/plain", text }, { type: "public.utf8-plain-text", text: "PNG" },
          { type: "public.text", text: "CCO" }
        ] })).toMatchObject({ kind: "plain-text", text, sourceType: "text/plain", fallbackImage: image,
        chemistryCandidates: [
          { kind: "smiles-list", text, sourceType: "text/plain" },
          { kind: "smiles", text: "PNG", sourceType: "public.utf8-plain-text" },
          { kind: "smiles", text: "CCO", sourceType: "public.text" }
        ] });
    }
    expect(inspectClipboardPayload({ types: ["image/png", "text/plain"], imageItems: [image],
      textItems: [{ type: "text/plain", text: "PNG PNG" }] })).toMatchObject({
      kind: "plain-text", text: "PNG PNG", fallbackImage: image,
      chemistryCandidates: [{ kind: "smiles-list", text: "PNG PNG", sourceType: "text/plain" }]
    });
    expect(inspectClipboardPayload({ types: ["image/png", "text/plain"], imageItems: [image],
      textItems: [{ type: "text/plain", text: "CCO" }, { type: "public.text", text: "CCN CCC" }] }))
      .toMatchObject({ kind: "smiles", chemistryCandidates: [
        { kind: "smiles", text: "CCO", sourceType: "text/plain" },
        { kind: "smiles-list", text: "CCN CCC", sourceType: "public.text" }
      ] });
  });

  it("refuses incomplete SVG source and image flavors instead of creating a blank picture", () => {
    const text = "<svg ";
    const payloads = [
      { types: ["text/plain"], textItems: [{ type: "text/plain", text }] },
      { types: ["image/svg+xml"], textItems: [], imageItems: [
        { type: "image/svg+xml" as const, bytesBase64: Buffer.from(text).toString("base64") }
      ] }
    ];
    for (const payload of payloads) {
      expect(inspectClipboardPayload(payload)).toMatchObject({ kind: "image-refused",
        message: "Couldn't paste the SVG: it isn't well-formed XML: invalid or incomplete markup." });
    }
  });

  it("refuses skipped-only pictures with the native reason while retaining chemistry precedence", () => {
    const skippedImageItems = [{ type: "image/png", byteLength: 32715571,
      reason: "PNG is 31.2 MB; the limit is 25 MB." }];
    expect(inspectClipboardPayload({ types: ["image/png"], textItems: [], skippedImageItems })).toMatchObject({
      kind: "image-refused", message: "Couldn't paste the picture: PNG is 31.2 MB; the limit is 25 MB."
    });
    expect(inspectClipboardPayload({ types: [], skippedImageItems,
      textItems: [{ type: "chemical/x-daylight-smiles", text: "CCO" }] }).kind).toBe("smiles");
    expect(inspectClipboardPayload({ types: [], skippedImageItems,
      textItems: [{ type: "text/plain", text: "some prose" }] }).kind).toBe("image-refused");
    expect(inspectClipboardPayload({ types: [], skippedImageItems,
      imageItems: [{ type: "image/svg+xml", bytesBase64: "PHN2Zy8+" }], textItems: [] }).kind).toBe("image");
  });

  it("recognizes SVG roots after XML prologs without turning SVG source into a text box", () => {
    for (const text of [
      "<svg/>",
      ' \uFEFF <?xml version="1.0"?>\n<!-- comment -->\n<svg class="spectrum"></svg>',
      '<!-- before --><svg xmlns="http://www.w3.org/2000/svg"/>',
      '<svg width="1in" height="0.5in"><text>δ &amp; Δ</text>\r\n</svg>'
    ]) {
      const result = inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] });
      expect(result).toMatchObject({ kind: "image", image: { type: "image/svg+xml" } });
      const expected = text.includes('xmlns="') ? text : text.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
      if (result.kind === "image") expect(Buffer.from(result.image.bytesBase64, "base64").toString("utf8")).toBe(expected);
    }
    for (const text of ["This mentions <svg in a sentence", "<svgish/>", "<!-- comment --><other><svg/></other>"]) {
      expect(inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] }))
        .toMatchObject({ kind: "plain-text", text });
    }
    expect(inspectClipboardPayload({ types: ["image/svg+xml"],
      textItems: [{ type: "image/svg+xml", text: "<svg/>" }] }).kind).toBe("image");
  });

  it("does not treat ambiguous plain SMILES-looking text as chemistry without a SMILES type", () => {
    const detected = inspectClipboardPayload({
      types: ["public.utf8-plain-text"],
      textItems: [{ type: "public.utf8-plain-text", text: "CCO" }]
    });

    expect(detected.kind).toBe("plain-text");
  });

  it("accepts explicit SMILES clipboard types as chemistry payloads", () => {
    const detected = inspectClipboardPayload({
      types: ["chemical/x-daylight-smiles"],
      textItems: [{ type: "chemical/x-daylight-smiles", text: "CCO" }]
    });

    expect(detected).toMatchObject({
      kind: "smiles",
      text: "CCO"
    });
  });

  it("classifies plain-text InChI as an inchi payload (not yet importable)", () => {
    const detected = inspectClipboardPayload({
      types: ["public.utf8-plain-text"],
      textItems: [{ type: "public.utf8-plain-text", text: "InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3" }]
    });

    expect(detected).toMatchObject({ kind: "inchi", text: "InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3" });
  });

  it("reports CDXML and CDX as detected but not implemented", () => {
    expect(inspectClipboardPayload({
      types: ["public.utf8-plain-text"],
      textItems: [{ type: "public.utf8-plain-text", text: "<CDXML><page /></CDXML>" }]
    })).toMatchObject({
      kind: "cdxml",
      warnings: [{ code: "clipboard.cdxml_not_implemented" }]
    });

    expect(isCdxType("com.cambridgesoft.ChemDraw.CDX")).toBe(true);
    expect(inspectClipboardPayload({
      types: ["com.cambridgesoft.ChemDraw.CDX"],
      textItems: []
    })).toMatchObject({
      kind: "cdx",
      warnings: [{ code: "clipboard.cdx_not_implemented" }]
    });
  });

  it("treats every spelling of the web-archive flavor as markup", () => {
    expect(isMarkupType("com.apple.webarchive")).toBe(true);
    expect(isMarkupType("Apple Web Archive pasteboard type")).toBe(true);
    expect(isMarkupType("web-archive")).toBe(true);
    expect(isMarkupType("chemical/x-mdl-molfile")).toBe(false);
  });

  it("reports vector-only pasteboards instead of pretending they are chemistry", () => {
    expect(isVectorArtworkType("public.pdf")).toBe(true);

    const detected = inspectClipboardPayload({
      types: ["public.pdf", "public.svg"],
      textItems: []
    });

    expect(detected).toMatchObject({
      kind: "vector-only",
      warnings: [{ code: "clipboard.vector_only" }]
    });
  });
});

describe("looksLikeInchi", () => {
  it("matches standard and non-standard InChI prefixes", () => {
    expect(looksLikeInchi("InChI=1S/CH4/h1H4")).toBe(true);
    expect(looksLikeInchi("  InChI=1/C2H6O/c1-2-3/h3H,2H2,1H3")).toBe(true);
  });
  it("rejects SMILES and prose", () => {
    expect(looksLikeInchi("C[C@H](F)Cl")).toBe(false);
    expect(looksLikeInchi("the inchi is below")).toBe(false);
  });
});

describe("looksLikeSmiles (pre-filter only — never asserts validity)", () => {
  it("accepts whitespace-free chemical-charset tokens", () => {
    expect(looksLikeSmiles("CCO")).toBe(true);
    expect(looksLikeSmiles("C[C@H](F)Cl")).toBe(true);
    expect(looksLikeSmiles("c1ccccc1")).toBe(true);
  });
  it("rejects prose, single characters, InChI, and empty input", () => {
    expect(looksLikeSmiles("reaction conditions: rt, 1 h")).toBe(false); // has spaces
    expect(looksLikeSmiles("C")).toBe(false); // too short
    expect(looksLikeSmiles("InChI=1S/CH4/h1H4")).toBe(false);
    expect(looksLikeSmiles("123")).toBe(false); // no element letter
  });
});

describe("V3000 line continuations", () => {
  it("joins a wrapped line instead of dropping everything after the wrap", () => {
    // V3000 wraps long lines: the line ends with "-" and the rest follows on the next "M  V30 "
    // line. Splitting on newlines without rejoining silently dropped the tail — here a formal
    // charge that happened to fall past the wrap, so the anion pasted as a neutral atom.
    const wrapped = [
      "ChemDraft V3000",
      "  ChemDraft",
      "",
      "  0  0  0  0  0  0            999 V3000",
      "M  V30 BEGIN CTAB",
      "M  V30 COUNTS 2 1 0 0 0",
      "M  V30 BEGIN ATOM",
      "M  V30 1 C -0.7500 0.0000 0.0000 0",
      // The wrap falls between tokens, which is where a conforming writer puts it: the trailing
      // "-" is purely the continuation marker, and the charge follows intact on the next line.
      "M  V30 2 O 0.7500 0.0000 0.0000 0 -",
      "M  V30 CHG=-1",
      "M  V30 END ATOM",
      "M  V30 BEGIN BOND",
      "M  V30 1 1 1 2",
      "M  V30 END BOND",
      "M  V30 END CTAB",
      "M  END"
    ].join("\n");

    const parsed = parseMolfileGraph(wrapped);

    expect(parsed.atoms).toHaveLength(2);
    expect(parsed.atoms[1]).toMatchObject({ element: "O", formalCharge: -1 });
    expect(parsed.bonds).toHaveLength(1);
  });

  it("still parses an unwrapped file identically", () => {
    const parsed = parseMolfileGraph(etheneV3000);
    expect(parsed.atoms).toHaveLength(2);
    expect(parsed.atoms[1]).toMatchObject({ element: "C", formalCharge: -1 });
    expect(parsed.bonds).toHaveLength(1);
  });
});

describe("markup flavors are never pasted as text", () => {
  it("ignores an HTML-only clipboard instead of pasting its source", () => {
    // WebKit publishes `public.html` for anything copied inside a web view. Reading that flavor as
    // text pasted the page's own markup into the drawing — the "<!DOCTYPE html>" text box.
    const detected = inspectClipboardPayload({
      types: ["public.html"],
      textItems: [{
        type: "public.html",
        text: "<!DOCTYPE html>\n<html><body><p>SH</p></body></html>"
      }]
    });

    expect(detected.kind).toBe("empty");
  });

  it("still reads the plain-text flavor an HTML copy travels with", () => {
    const detected = inspectClipboardPayload({
      types: ["public.html", "public.utf8-plain-text"],
      textItems: [
        { type: "public.html", text: "<!DOCTYPE html>\n<html><body><p>catalyst A</p></body></html>" },
        { type: "public.utf8-plain-text", text: "catalyst A" }
      ]
    });

    expect(detected).toMatchObject({ kind: "plain-text", text: "catalyst A" });
  });

  it("still reads a molfile that arrives in a rich-text flavor", () => {
    // The markup rule is a LAST-RESORT rule: structure detection runs over every flavor first, so
    // a molfile keeps pasting as a structure whatever flavor carried it.
    const detected = inspectClipboardPayload({
      types: ["public.rtf"],
      textItems: [{ type: "public.rtf", text: cyclopropaneV2000 }]
    });

    expect(detected.kind).toBe("molfile");
  });
});

describe("molfile detection is structural, not keyword-matching", () => {
  it("does not classify ordinary prose that happens to contain V3000 or V2000", () => {
    // A bare version keyword is not evidence of a molfile. Classifying prose as one sent it to a
    // parser that throws, and the exception escaped the whole paste handler — so pasting a line of
    // text into the canvas did nothing at all, with no message.
    expect(detectMolfileFormat("Bruker V3000 spectrometer manual")).toBeUndefined();
    expect(detectMolfileFormat("see appendix V2000 for the calibration table")).toBeUndefined();
    expect(detectMolfileFormat("Exported from V3000-series software on Tuesday")).toBeUndefined();
  });

  it("still recognises real molfiles", () => {
    expect(detectMolfileFormat(etheneV3000)).toBe("molfile-v3000");
    expect(detectMolfileFormat(cyclopropaneV2000)).toBe("molfile-v2000");
  });
});

function lengthPrefixedClipboardMolfile(lines: readonly string[]): string {
  return lines.map((line) => `\0${String.fromCharCode(line.length)}${line}`).join("");
}

describe("findSingleReadableSdRecord", () => {
  const CL = [
    "chlorine",
    "  ChemDraft         2D",
    "",
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ];
  const F = [
    "fluorine",
    "  ChemDraft         2D",
    "",
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 F   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ];
  const BAD = [
    "short table", "  ChemDraft         2D", "",
    "  2  0  0  0  0  0  0  0  0  0999 V2000",
    CL[4], "M  ISO  1   1  37", "M  END"
  ];
  const D = [">  <NOTE>", "sample description", ""];
  const S = "$$$$";
  const LF = "\n", CRLF = "\r\n";
  const chlorine = (leftOut: number) => ({ text: CL.join(LF), format: "molfile-v2000", leftOut });

  it("returns the sole readable record after a data-only record in LF, CRLF and with a trailing NUL", () => {
    expect(findSingleReadableSdRecord([...D, S, ...CL].join(LF))).toEqual(chlorine(1));
    expect(findSingleReadableSdRecord([...D, S, ...CL].join(CRLF))).toEqual(chlorine(1));
    expect(findSingleReadableSdRecord([...D, S, ...CL].join(LF) + "\0")).toEqual(chlorine(1));
    expect(findSingleReadableSdRecord([...D, " \t$$$$\t ", ...CL].join(LF))).toEqual(chlorine(1));
  });

  it("keeps a final LF and an empty title verbatim", () => {
    expect(findSingleReadableSdRecord([...D, S, ...CL].join(LF) + LF))
      .toEqual({ text: CL.join(LF) + LF, format: "molfile-v2000", leftOut: 1 });
    const untitled = ["", ...CL.slice(1)];
    expect(findSingleReadableSdRecord([...D, S, ...untitled].join(LF)))
      .toEqual({ text: untitled.join(LF), format: "molfile-v2000", leftOut: 1 });
  });

  it("counts each nonblank other piece once", () => {
    expect(findSingleReadableSdRecord(["", " \t", S, ...CL, S, ""].join(LF))).toEqual(chlorine(0));
    expect(findSingleReadableSdRecord([...D, S, "ordinary continuation", S, ...CL].join(LF))).toEqual(chlorine(2));
    expect(findSingleReadableSdRecord([">  <NOTE>", "sample description", "", "ordinary continuation", S, ...CL].join(LF)))
      .toEqual(chlorine(1));
  });

  it("returns undefined without a separator, with no readable piece, or when another piece is detected", () => {
    expect(findSingleReadableSdRecord(CL.join(LF))).toBeUndefined();
    expect(findSingleReadableSdRecord([...F, S, ...CL].join(LF))).toBeUndefined();
    // BAD is recognized as V2000 but its second atom row is missing.
    expect(findSingleReadableSdRecord([...D, S, ...BAD, S, ...CL].join(LF))).toBeUndefined();
    expect(findSingleReadableSdRecord([...D, S, ...D].join(LF))).toBeUndefined();
  });

  it("caps recovery at 500 pieces and refuses a huge run of separators quickly", () => {
    const run = (separators: number) => [...D, ...Array<string>(separators).fill(S), ...CL].join(LF);
    // 499 separators make 500 pieces, 498 of them blank: still recovered, blanks never counted.
    expect(findSingleReadableSdRecord(run(499))).toEqual(chlorine(1));
    expect(findSingleReadableSdRecord(run(500))).toBeUndefined();
    const started = Date.now();
    expect(findSingleReadableSdRecord(run(2_000_000))).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("counts separators after normalization: NUL-broken separator lines beyond the cap refuse quickly", () => {
    const broken = "$$\0$$";
    const run = (separators: number) => [...D, ...Array<string>(separators).fill(broken), ...CL].join(LF);
    expect(findSingleReadableSdRecord(run(499))).toEqual(chlorine(1));
    expect(findSingleReadableSdRecord(run(500))).toBeUndefined();
    const started = Date.now();
    expect(findSingleReadableSdRecord(run(2_000_000))).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("does not count `$$$$` inside a field value toward the cap", () => {
    const field = [">  <NOTE>", "$$$$".repeat(499), ""];
    expect(findSingleReadableSdRecord([...D, S, ...CL, ...field].join(LF)))
      .toEqual({ text: [...CL, ...field].join(LF), format: "molfile-v2000", leftOut: 1 });
    const many = [">  <NOTE>", "$$$$".repeat(5000), ""];
    expect(findSingleReadableSdRecord([...D, S, ...CL, ...many].join(LF)))
      .toEqual({ text: [...CL, ...many].join(LF), format: "molfile-v2000", leftOut: 1 });
  });
});

describe("MOL connection table: one record list, read fail-closed", () => {
  const { parseMolfileGraph, detectMolfileFormat } = outsideReaderUnderTest;
  const LF = "\n";
  const CO = [
    "methanol", "  ChemDraft         2D", "",
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ];
  /** A V3000 N-F table (2 atoms, 1 bond: the same counts as C-O), every line prefixed by `indent`. */
  const nf = (indent: string, atoms = ["M  V30 1 N 0 0 0 0", "M  V30 2 F 1.5 0 0 0"]) => [
    "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB", `M  V30 COUNTS ${atoms.length} 1 0 0 0`, "M  V30 BEGIN ATOM", ...atoms, "M  V30 END ATOM",
    "M  V30 BEGIN BOND", "M  V30 1 1 1 2", "M  V30 END BOND", "M  V30 END CTAB", "M  END"
  ].map(line => indent + line);
  const X = (atoms: string[], counts = `${atoms.length} 0`) => [
    "chlorine", "  ChemDraft         2D", "",
    "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB", `M  V30 COUNTS ${counts} 0 0 0`, "M  V30 BEGIN ATOM", ...atoms, "M  V30 END ATOM",
    "M  V30 END CTAB", "M  END"
  ];
  const elements = (text: string) => parseMolfileGraph(text).atoms.map(atom => atom.element);
  const refusal = (index: number, line: string, reason: string) => `MOL paste refused: line ${index} ("${line}") ${reason}`;
  const indented = "is an M  V30 record indented with whitespace inside the connection table; it is neither read nor skipped.";
  const singleSpaceEnd = 'is not the M  END terminator (written "M  END", with two spaces); the connection table is not read past it.';

  // Until the SD package (P-08): the strict reader refuses SD text as not read yet, and
  // readMolfileCtab is the strict reader's in both runs, so both runs record these cases as
  // expected failures. P-08 turns `fails` back to `releaseReaderRun`.
  const untilSdPackage = true;
  it.each([["two spaces", "  "], ["a tab", "\t"], ["no indent", ""]])(
    "reads the V2000 structure of an SD record whose NOTE field holds a V3000 N-F table (%s)", { fails: untilSdPackage }, (_name, indent) => {
      const text = [...CO, ">  <NOTE>", ...nf(indent), "", "$$$$", ""].join(LF);
      expect(detectMolfileFormat(text)).toBe("molfile-v2000");
      const graph = parseMolfileGraph(text);
      expect(graph.atoms.map(atom => atom.element)).toEqual(["C", "O"]);
      expect(graph.bonds).toHaveLength(1);
      const ctab = readMolfileCtab(text);
      expect(ctab.end).toBe(7);
      expect(ctab.records.map(record => record.text)).toEqual(CO.slice(4, 7));
      expect(() => assertMolfilePasteCounts(text, graph)).not.toThrow();
      // The count check reads the V2000 table too, never the table in the data field.
      const nff = [...CO, ">  <NOTE>", ...nf(indent, ["M  V30 1 N 0 0 0 0", "M  V30 2 F 1.5 0 0 0", "M  V30 3 F 3 0 0 0"]), "", "$$$$"]
        .join(LF);
      expect(() => assertMolfilePasteCounts(nff, graph)).not.toThrow();
      expect(() => assertMolfilePasteCounts(nff, { atoms: [1, 2, 3], bonds: [1] }))
        .toThrow("The V2000 counts line declares 2 atoms and 1 bond, but the paste produced 3 atoms and 1 bond.");
    });

  it("refuses a continued COUNTS record followed by plain text and an indented M  V30 line", { fails: releaseReaderRun }, () => {
    const lines = [
      ...X([]).slice(0, 5), "M  V30 COUNTS 2 -", "plain text", "  M  V30 1 0 0 0",
      "M  V30 BEGIN ATOM", "M  V30 1 Cl 0 0 0 0", "M  V30 2 Cl 1.5 0 0 0", "M  V30 END ATOM",
      "M  V30 BEGIN BOND", "M  V30 1 1 1 2", "M  V30 END BOND", "M  V30 END CTAB", "M  END"
    ];
    const reason = 'MOL paste refused: line 6 ends with "-", continuing a V3000 record, but the next line, ';
    expect(() => parseMolfileGraph(lines.join(LF))).toThrow(`${reason}line 7 ("plain text"), is not an M  V30 line.`);
    expect(() => readMolfileCtab(lines.join(LF))).toThrow(`${reason}line 7 ("plain text"), is not an M  V30 line.`);
    // Without the plain text, the indented line is no continuation either; nor is a blank line.
    const direct = lines.filter(line => line !== "plain text").join(LF);
    expect(() => parseMolfileGraph(direct)).toThrow(`${reason}line 7 ("  M  V30 1 0 0 0"), is not an M  V30 line.`);
    const blank = lines.map(line => line === "plain text" ? "" : line).join(LF);
    expect(() => parseMolfileGraph(blank)).toThrow(`${reason}line 7 (""), is not an M  V30 line.`);
    // A continuation must reach an M  V30 line before the table ends.
    const last = [...X(["M  V30 1 Cl 0 0 0 0 -"]).slice(0, 8), "M  END"].join(LF);
    expect(() => parseMolfileGraph(last)).toThrow('line 8 ends with "-", continuing a V3000 record, but the next line, ' +
      'line 9 ("M  END"), is not an M  V30 line.');
  });

  it("still joins a continuation followed directly by an M  V30 line", () => {
    const text = X(["M  V30 1 Cl 0 0 0 0 -", "M  V30 CHG=-1"], "1 0").join(LF);
    const graph = parseMolfileGraph(text);
    expect(graph.atoms.map(atom => [atom.element, atom.formalCharge])).toEqual([["Cl", -1]]);
    expect(readMolfileCtab(text).records.map(record => [record.line, record.text]))
      .toContainEqual([8, "1 Cl 0 0 0 0 CHG=-1"]);
    expect(() => assertMolfilePasteCounts(text, graph)).not.toThrow();
  });

  it.each([["two spaces", "  "], ["a tab", "\t"], ["one space", " "]])(
    "refuses an M  V30 record indented with %s inside a CTAB, naming the line", { fails: releaseReaderRun }, (_name, indent) => {
      const line = `${indent}M  V30 2 F 1.5 0 0 0`;
      for (const counts of ["1 0", "2 0"]) {
        const text = X(["M  V30 1 Cl 0 0 0 0", line], counts).join(LF);
        expect(() => parseMolfileGraph(text)).toThrow(refusal(9, line, indented));
        expect(() => assertMolfilePasteCounts(text, { atoms: [1], bonds: [] })).toThrow(refusal(9, line, indented));
      }
      // The same line inside a V2000 table.
      const v2000 = [...CO.slice(0, 7), `${indent}M  V30 BEGIN CTAB`, "M  END"].join(LF);
      expect(() => parseMolfileGraph(v2000)).toThrow(refusal(8, `${indent}M  V30 BEGIN CTAB`, indented));
    });

  it("refuses a second table after a single-space M END", { fails: releaseReaderRun }, () => {
    const F = ["fluorine", "  ChemDraft         2D", "",
      "  1  0  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 F   0  0  0  0  0  0  0  0  0  0  0  0"];
    const CL = X(["M  V30 1 Cl 0 0 0 0"]);
    const v2000Cl = ["chlorine", "  ChemDraft         2D", "", "  1  0  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0", "M  END"];
    for (const second of [CL, v2000Cl]) {
      const text = [...F, "M END", ...second].join(LF);
      expect(() => parseMolfileGraph(text)).toThrow(refusal(6, "M END", singleSpaceEnd));
      expect(() => assertMolfilePasteCounts(text, { atoms: [1], bonds: [] })).toThrow(refusal(6, "M END", singleSpaceEnd));
    }
    // A V3000 table ended by a single-space M END, before a V2000 table.
    const v3000First = [...CL.slice(0, -1), " M END ", ...v2000Cl].join(LF);
    expect(() => parseMolfileGraph(v3000First)).toThrow(refusal(11, " M END", singleSpaceEnd));
  });

  it("refuses a second BEGIN CTAB before M  END", { fails: releaseReaderRun }, () => {
    const rgroup = [...X(["M  V30 1 Cl 0 0 0 0"]).slice(0, -1), "M  V30 BEGIN RGROUP 1", "M  V30 BEGIN CTAB",
      "M  V30 COUNTS 1 0 0 0 0", "M  V30 BEGIN ATOM", "M  V30 1 F 0 0 0 0", "M  V30 END ATOM", "M  V30 END CTAB",
      "M  V30 END RGROUP", "M  END"].join(LF);
    expect(() => parseMolfileGraph(rgroup))
      .toThrow(refusal(12, "M  V30 BEGIN CTAB", "starts a second connection table before the first one's M  END."));
  });

  it("refuses an SD separator before M  END", { fails: releaseReaderRun }, () => {
    const unterminated = [...X(["M  V30 1 Cl 0 0 0 0"]).slice(0, -1), "$$$$", ...CO, "$$$$"].join(LF);
    expect(() => parseMolfileGraph(unterminated)).toThrow('MOL paste refused: the SD record separator on line 11 ("$$$$") ' +
      "ends the record before its connection table reaches M  END.");
  });

  it("reads a V2000 alias whose text looks like M  V30 BEGIN CTAB as the alias, not a record", { fails: releaseReaderRun }, () => {
    const text = [...CO.slice(0, 7), "A    1", "M  V30 BEGIN CTAB", "M  END"].join(LF);
    expect(detectMolfileFormat(text)).toBe("molfile-v2000");
    const graph = parseMolfileGraph(text);
    expect(graph.atoms.map(atom => atom.element)).toEqual(["C", "O"]);
    expect(readMolfileCtab(text).records.at(-1)).toEqual({ line: 9, text: "M  V30 BEGIN CTAB", data: true });
    expect(() => assertMolfilePasteCounts(text, graph)).not.toThrow();
    // Alias text is never read as a property line either.
    const charged = [...CO.slice(0, 7), "A    1", "M  CHG  1   1   1", "M  END"].join(LF);
    expect(parseMolfileGraph(charged).atoms.map(atom => atom.formalCharge)).toEqual([0, 0]);
  });

  it.each(["M  V30", "M  V30   "])("never counts an empty %j record as an atom", { fails: releaseReaderRun }, empty => {
    const declaredTwo = X(["M  V30 1 Cl 0 0 0 0", empty], "2 0").join(LF);
    expect(() => parseMolfileGraph(declaredTwo))
      .toThrow("The V3000 counts line declares 2 atoms and 0 bonds, but the paste produced 1 atom and 0 bonds.");
    expect(readMolfileCtab(declaredTwo).records.map(record => record.text)).not.toContain("");
    expect(() => assertMolfilePasteCounts(declaredTwo, { atoms: [1], bonds: [] }))
      .toThrow("The V3000 counts line declares 2 atoms and 0 bonds, but the paste produced 1 atom and 0 bonds.");
    const declaredOne = X(["M  V30 1 Cl 0 0 0 0", empty], "1 0").join(LF);
    expect(elements(declaredOne)).toEqual(["Cl"]);
    expect(() => assertMolfilePasteCounts(declaredOne, parseMolfileGraph(declaredOne))).not.toThrow();
  });

  it.each(["  M  V30", "\tM  V30", " M  V30  "])("refuses an indented empty %j record instead of counting it", { fails: releaseReaderRun }, empty => {
    const text = X(["M  V30 1 Cl 0 0 0 0", empty], "2 0").join(LF);
    expect(() => parseMolfileGraph(text)).toThrow(refusal(9, empty.trimEnd(), indented));
  });
});
