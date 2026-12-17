import { useMemo } from "react";
import {
  type ChemDraftDocument, type DocumentPage, type PictureDisplayPlan, pictureDisplayLimitNotice, planDocumentPictureDisplay
} from "@chemdraft/chem-core";

/**
 * The display memory limit for the canvas (chem-core's pictureDisplayBudget.ts), planned over the whole
 * document: pictures are admitted in document order (page order, then drawing order), so the count of
 * pictures not shown covers every page, and the pictures shown on the displayed page are the ones the
 * whole document's plan shows there. `displayedPage` is the page the canvas draws (its display copy,
 * with any previews); it stands in for the document page with the same id. Without `documentPages`
 * only `displayedPage` is planned, and the count covers that page alone.
 */
export function planCanvasPictureDisplay(displayedPage: DocumentPage, documentPages?: readonly DocumentPage[]): PictureDisplayPlan {
  const pages = documentPages?.some(page => page.id === displayedPage.id)
    ? documentPages.map(page => page.id === displayedPage.id ? displayedPage : page)
    : [displayedPage, ...(documentPages ?? [])];
  return planDocumentPictureDisplay(pages);
}

/** `planCanvasPictureDisplay`, kept while the displayed page and the document's pages stay the same. */
export function useCanvasPictureDisplay(displayedPage: DocumentPage, documentPages?: readonly DocumentPage[]): PictureDisplayPlan {
  return useMemo(() => planCanvasPictureDisplay(displayedPage, documentPages), [displayedPage, documentPages]);
}

/**
 * For the app's status line: how many of the document's pictures (all pages) the canvas does not
 * show because of the display memory limit, and the notice that says so (undefined when every
 * picture is shown). The same count the canvas notice gives when the canvas is told the document's pages.
 */
export function documentPictureDisplayStatus(document: Pick<ChemDraftDocument, "pages">): { skippedCount: number; notice?: string } {
  const { skippedCount } = planDocumentPictureDisplay(document.pages);
  const notice = pictureDisplayLimitNotice(skippedCount);
  return notice ? { skippedCount, notice } : { skippedCount };
}

/** `documentPictureDisplayStatus`, kept while the document's pages stay the same. */
export function useDocumentPictureDisplayStatus(document: Pick<ChemDraftDocument, "pages">): { skippedCount: number; notice?: string } {
  const pages = document.pages;
  return useMemo(() => documentPictureDisplayStatus({ pages }), [pages]);
}
