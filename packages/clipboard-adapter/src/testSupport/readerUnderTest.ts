// The kept reader tests take the reader for text from outside the app from here. In the ordinary
// run it is the release reader; in the strict run (`--mode strict-mol`) MOL text goes to the
// strict reader, and RXN block extraction refuses until the strict reader reads that text.
import {
  detectMolfileFormat,
  detectOutsideMolfileFormat,
  extractRxnMolfileBlocks,
  parseMolfileGraph,
  readOutsideMolfileGraph
} from "../index";

export const strictRun = import.meta.env.MODE === "strict-mol";
export const releaseReaderRun = !strictRun;

type OutsideReader = {
  parseMolfileGraph: typeof parseMolfileGraph;
  detectMolfileFormat: typeof detectMolfileFormat;
  extractRxnMolfileBlocks: typeof extractRxnMolfileBlocks;
};

function strictReaderRefusal(): never {
  throw new Error("MOL paste refused: the strict MOL reader cannot read MOL text yet.");
}

const strictReader: OutsideReader = {
  parseMolfileGraph: readOutsideMolfileGraph,
  detectMolfileFormat: detectOutsideMolfileFormat,
  extractRxnMolfileBlocks: (..._args: Parameters<typeof extractRxnMolfileBlocks>): ReturnType<typeof extractRxnMolfileBlocks> => strictReaderRefusal()
};

export const outsideReaderUnderTest: OutsideReader = strictRun
  ? strictReader
  : { parseMolfileGraph, detectMolfileFormat, extractRxnMolfileBlocks };
