/**
 * The SVG form a kept JPEG travels in (an `<image>` holding the JPEG, with the transform that turns it
 * upright), its EXIF orientation maps, and the frame check for a JPEG PDF export embeds as it is.
 * Moved here unchanged from `packages/export-engine/src/jpegPicture.ts`, which re-exports them and
 * keeps the reader exports use (`readJpegPicture`), so the CDX/CDXML importer writes exactly the form
 * a dropped JPEG is stored in. See export-engine's `jpegPicture.ts` for the whole design.
 */

/** EXIF orientation: 1 upright; 2-4 mirrored or turned; 5-8 also swap width and height. */
export type JpegOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** The upright size of a picture stored at `width` × `height` with `orientation`. */
export function orientedJpegSize(width: number, height: number, orientation: JpegOrientation): { width: number; height: number } {
  return orientation >= 5 ? { width: height, height: width } : { width, height };
}

/**
 * The affine map `[a, b, c, d, e, f]` (SVG `matrix()`, canvas `setTransform`, PDF `cm`) that draws a
 * picture stored at `width` × `height` upright in its oriented box; undefined for orientation 1.
 */
export function jpegOrientationMatrix(width: number, height: number, orientation: JpegOrientation): [number, number, number, number, number, number] | undefined {
  switch (orientation) {
    case 1: return undefined;
    case 2: return [-1, 0, 0, 1, width, 0];
    case 3: return [-1, 0, 0, -1, width, height];
    case 4: return [1, 0, 0, -1, 0, height];
    case 5: return [0, 1, 1, 0, 0, 0];
    case 6: return [0, 1, -1, 0, height, 0];
    case 7: return [0, -1, -1, 0, height, width];
    case 8: return [0, -1, 1, 0, 0, width];
  }
}

/**
 * The SVG picture that shows `jpegBase64` (stored `width` × `height` pixels) upright, sized one pixel
 * per page unit like any picture without a density. Written in the form the SVG sanitizer leaves
 * unchanged, so storing it needs no sanitizing pass.
 */
export function jpegPictureSvg(jpegBase64: string, width: number, height: number, orientation: JpegOrientation): string {
  const size = orientedJpegSize(width, height, orientation);
  const matrix = jpegOrientationMatrix(width, height, orientation);
  const transform = matrix ? ` transform="matrix(${matrix.join(" ")})"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">`
    + `<image width="${width}" height="${height}" preserveAspectRatio="none"${transform} href="data:image/jpeg;base64,${jpegBase64}"/></svg>`;
}

/** Characters `jpegPictureSvg` writes for a JPEG of `byteLength` bytes, without building it. */
export function jpegPictureSvgLength(byteLength: number, width: number, height: number, orientation: JpegOrientation): number {
  return jpegPictureSvg("", width, height, orientation).length + Math.ceil(byteLength / 3) * 4;
}

/**
 * The size of a JPEG jsPDF embeds as it is (DCTDecode) and every PDF reader decodes: a baseline,
 * extended or progressive Huffman frame of 8-bit greyscale or YCbCr samples. jsPDF finds the frame
 * by its own walk (from the second segment, taking the first marker from C0 to C7, a DHT included,
 * as the frame), so the frame must be what that walk reaches: no fill bytes, no DHT before it, and
 * not the first segment. Undefined otherwise; CMYK too, whose Adobe inversion needs a Decode array
 * jsPDF does not write, and arithmetic, lossless and 12-bit frames, which readers may not decode.
 */
export function pdfEmbeddableJpegFrame(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  for (let offset = 2; offset + 4 <= bytes.length;) {
    const marker = bytes[offset + 1]!;
    // Fill bytes, a second image, the scan or a restart before the frame: not jsPDF's walk.
    if (bytes[offset] !== 0xff || marker === 0xff || marker === 0xd8 || marker === 0xd9 || marker === 0xda || marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)) return undefined;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (length < 2 || offset + 2 + length > bytes.length) return undefined;
    if (marker >= 0xc0 && marker <= 0xc7) {
      if (offset === 2 || marker > 0xc2 || length < 8) return undefined;
      const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
      const components = bytes[offset + 9];
      return bytes[offset + 4] === 8 && (components === 1 || components === 3) && width > 0 && height > 0 ? { width, height } : undefined;
    }
    // Arithmetic-coded frames (C9-CB, CD-CF); C8 is reserved and CC defines arithmetic conditioning.
    if (marker >= 0xc9 && marker <= 0xcf && marker !== 0xcc) return undefined;
    offset += 2 + length;
  }
  return undefined;
}
