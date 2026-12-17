// The kept MOL paste tests take their run-dependent functions from here. In the ordinary run
// they are the release functions; in the strict run (`--mode strict-mol`) the paste entry gets
// "strict" as its fifth argument and the RXN block splitter refuses until the strict reader
// reads RXN text.
import { extractRxnMolfileBlocks as releaseExtractRxnMolfileBlocks } from "@chemdraft/clipboard-adapter";
import { applyClipboardPastePayload as releaseApplyClipboardPastePayload } from "../documentWorkflow";

type PasteArguments = Parameters<typeof releaseApplyClipboardPastePayload>;

export const strictRun = import.meta.env.MODE === "strict-mol";
export const releaseReaderRun = !strictRun;

export function applyClipboardPastePayload(
  document: PasteArguments[0],
  payload: PasteArguments[1],
  point: PasteArguments[2],
  textStyle: PasteArguments[3] = {}
): ReturnType<typeof releaseApplyClipboardPastePayload> {
  return releaseApplyClipboardPastePayload(document, payload, point, textStyle, strictRun ? "strict" : "release");
}

function strictExtractRxnMolfileBlocks(
  ..._args: Parameters<typeof releaseExtractRxnMolfileBlocks>
): ReturnType<typeof releaseExtractRxnMolfileBlocks> {
  throw new Error("MOL paste refused: the strict MOL reader cannot read MOL text yet.");
}

export const extractRxnMolfileBlocks: typeof releaseExtractRxnMolfileBlocks =
  strictRun ? strictExtractRxnMolfileBlocks : releaseExtractRxnMolfileBlocks;
