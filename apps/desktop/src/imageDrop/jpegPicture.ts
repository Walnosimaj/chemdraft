/**
 * A dropped JPEG kept as its own encoded bytes, never re-encoded.
 *
 * The document stores pictures as PNG or SVG (`ImageObjectData.mimeType`), and 1.2.2 opens nothing
 * else, so the JPEG travels inside a one-element SVG (`export-engine/jpegPicture.ts`), which the canvas
 * draws as it is. SVG and PDF export, raster export and copy draw the JPEG itself, read back out of it.
 * The scan data stays byte for byte the camera's: a 1.7 MB photo is stored as about 3 MB, where its PNG
 * re-encode took 9.35 MB. A JPEG longer than 4096 px is scaled down and re-encoded once, on drop
 * (`prepareDroppedImage.ts`).
 *
 * EXIF orientation is applied by the SVG itself, never by a decoder. A kept JPEG carries only what
 * decoding and colour need. Of the application segments (APP0-APP15) three are kept, each only with
 * its own signature: APP0 starting "JFIF\0" (the JFIF header), APP2 starting "ICC_PROFILE\0" (the
 * colour profile) and APP14 starting "Adobe" (the colour transform flag a decoder needs to read YCCK
 * or CMYK data). Every other application segment is removed: APP1 (Exif and XMP), APP13 (Photoshop
 * and IPTC), APP0 JFXX thumbnails, APP2 MPF or FlashPix data, and the rest, which can hold camera
 * details, GPS location, names or preview pictures. Comment segments (COM) are removed too. They go
 * wherever they are, between the scans of a progressive file too, and so does anything after the
 * end-of-image marker (an appended preview or trailer). So no renderer can rotate the picture a second
 * time or ignore the tag, and the `<image>` carries the matching transform: a portrait phone photo is
 * upright everywhere it is drawn. It also keeps the photo's location and camera details out of the
 * document and out of SVG and PDF export, as the PNG re-encode did. Every other byte (the tables, the
 * frame, the scans and their entropy-coded data, restart markers, DRI and DNL) is kept byte for byte.
 */

// The SVG form itself (writer, reader, orientation maps) lives in export-engine, which reads it back.
export {
  jpegOrientationMatrix, jpegPictureSvg, jpegPictureSvgLength, orientedJpegSize, type JpegOrientation
} from "@chemdraft/export-engine";

// The reader (`readJpegStructure`, `readKeepableJpeg`) lives in chem-core, unchanged, so the CDX/CDXML
// importer reads an embedded JPEG exactly as a dropped one is read.
export {
  MAX_JPEG_SEGMENTS, readJpegStructure, readKeepableJpeg, type JpegStructure, type KeepableJpeg
} from "@chemdraft/chem-core";
