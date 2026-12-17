import { describe, expect, it } from "vitest";
import { createImageGraphicObject, type ChemDraftDocument, type DocumentObject } from "@chemdraft/chem-core";
import { applyDocumentObjectProjectedPlaneTilt, createPhase4Document } from "../documentWorkflow";
import { picturePngBase64 } from "../testSupport/imageFixture";
import {
  PICTURE_OUT_OF_PAGE_TURN_STATUS, isPictureObject, outOfPageEntryRefusal, outOfPageTurnRefusal, pictureTiltChangeRefusal
} from "./pictureTurn";

function withObject(object: DocumentObject): ChemDraftDocument {
  const base = createPhase4Document("Turn");
  return { ...base, pages: [{ ...base.pages[0]!, objects: [object] }] };
}

const picture = () => createImageGraphicObject({ mimeType: "image/png", dataBase64: picturePngBase64, center: { x: 300, y: 300 }, id: "image-1" });
const rect = { id: "rect-1", type: "graphic", graphicKind: "rect", x: 10, y: 10, width: 40, height: 20, rotation: 0, style: {}, data: {} } as unknown as DocumentObject;

describe("the out-of-page turn of a picture", () => {
  it("is refused for a picture with the plain status, and left to every other object", () => {
    expect(PICTURE_OUT_OF_PAGE_TURN_STATUS).toBe("Pictures can only be turned in the page.");
    expect(isPictureObject(picture())).toBe(true);
    expect(outOfPageTurnRefusal(picture())).toBe(PICTURE_OUT_OF_PAGE_TURN_STATUS);
    expect(isPictureObject(rect)).toBe(false);
    expect(outOfPageTurnRefusal(rect)).toBeUndefined();
    expect(outOfPageTurnRefusal(undefined)).toBeUndefined();
  });

  it("leaves a picture's document exactly as it was, while other art still tilts", () => {
    const pictureDocument = withObject(picture());
    expect(applyDocumentObjectProjectedPlaneTilt(pictureDocument, "image-1", 40, -25)).toBe(pictureDocument);
    const rectDocument = withObject(rect);
    const tilted = applyDocumentObjectProjectedPlaneTilt(rectDocument, "rect-1", 40, -25);
    expect(tilted).not.toBe(rectDocument);
    expect(tilted.pages[0]!.objects[0]!.style).toMatchObject({ tiltXDegrees: 40, tiltYDegrees: -25 });
  });

  it("opens the X/Y entry only for a picture that still has a tilt, and lets it move only toward flat", () => {
    const tilted = { ...picture(), style: { tiltXDegrees: 30, tiltYDegrees: -20 } } as DocumentObject;
    expect(outOfPageEntryRefusal(picture())).toBe(PICTURE_OUT_OF_PAGE_TURN_STATUS);
    expect(outOfPageEntryRefusal(tilted)).toBeUndefined();
    expect(outOfPageEntryRefusal(rect)).toBeUndefined();
    // The drag stays refused for every picture.
    expect(outOfPageTurnRefusal(tilted)).toBe(PICTURE_OUT_OF_PAGE_TURN_STATUS);
    for (const [x, y] of [[30, -20], [10, -20], [0, -20], [30, 0], [0, 0], [29.9999, -20.0004]]) {
      expect(pictureTiltChangeRefusal(tilted, x!, y!), `${x}, ${y}`).toBeUndefined();
    }
    for (const [x, y] of [[31, -20], [-10, -20], [30, 5], [10, -25], [0, 0.01]]) {
      expect(pictureTiltChangeRefusal(tilted, x!, y!), `${x}, ${y}`).toBe(PICTURE_OUT_OF_PAGE_TURN_STATUS);
    }
    expect(pictureTiltChangeRefusal(picture(), 0, 0)).toBeUndefined();
    expect(pictureTiltChangeRefusal(picture(), 5, 0)).toBe(PICTURE_OUT_OF_PAGE_TURN_STATUS);
    expect(pictureTiltChangeRefusal(rect, 40, -25)).toBeUndefined();
    const tiltedDocument = withObject(tilted);
    expect(applyDocumentObjectProjectedPlaneTilt(tiltedDocument, "image-1", 45, -20)).toBe(tiltedDocument);
    expect(applyDocumentObjectProjectedPlaneTilt(tiltedDocument, "image-1", 15, -20).pages[0]!.objects[0]!.style)
      .toMatchObject({ tiltXDegrees: 15, tiltYDegrees: -20 });
  });

  it("still takes a picture tilted by an earlier build back to flat", () => {
    const tiltedPicture = { ...picture(), style: { tiltXDegrees: 30, tiltYDegrees: 0 } } as DocumentObject;
    const flat = applyDocumentObjectProjectedPlaneTilt(withObject(tiltedPicture), "image-1", 0, 0);
    expect(flat.pages[0]!.objects[0]!.style).toMatchObject({ tiltXDegrees: 0, tiltYDegrees: 0 });
  });

  it("decides refusal from the rounded angle the update stores", () => {
    const tilted = { ...picture(), style: { tiltXDegrees: 30.0006, tiltYDegrees: 0 } } as DocumentObject;
    const document = withObject(tilted);
    expect(pictureTiltChangeRefusal(tilted, 30.0012, 0)).toBeUndefined();
    expect(applyDocumentObjectProjectedPlaneTilt(document, "image-1", 30.0012, 0)).not.toBe(document);
    expect(pictureTiltChangeRefusal(tilted, 30.0016, 0)).toBe(PICTURE_OUT_OF_PAGE_TURN_STATUS);
    expect(applyDocumentObjectProjectedPlaneTilt(document, "image-1", 30.0016, 0)).toBe(document);
  });

  it("allows a decrease with no refusal", () => {
    const tilted = { ...picture(), style: { tiltXDegrees: 30, tiltYDegrees: 0 } } as DocumentObject;
    expect(pictureTiltChangeRefusal(tilted, 29.5, 0)).toBeUndefined();
    expect(applyDocumentObjectProjectedPlaneTilt(withObject(tilted), "image-1", 29.5, 0).pages[0]!.objects[0]!.style)
      .toMatchObject({ tiltXDegrees: 29.5 });
  });
});
