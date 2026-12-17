// Issues of the strict reader: one shape for every refusal, so callers decide by `code`.
import type { FrameFacts, ReaderIssue } from "./result";

export type ReaderIssueInput = {
  code: string;
  prefix: ReaderIssue["prefix"];
  detail: string;
  desktop?: string;
  line?: number;
  atom?: number;
  bond?: number;
  record?: { ordinal: number; total: number };
  block?: { ordinal: number; label: string };
  frame?: FrameFacts;
  cause?: ReaderIssue;
};

/** A ReaderIssue whose message is prefix + detail; desktop defaults to the message. */
export function readerIssue(input: ReaderIssueInput): ReaderIssue {
  const { code, prefix, detail, desktop, ...located } = input;
  const message = prefix + detail;
  const issue: ReaderIssue = { code, prefix, detail, message, desktop: desktop ?? message };
  for (const [key, value] of Object.entries(located)) {
    if (value !== undefined) Object.assign(issue, { [key]: value });
  }
  return issue;
}

/** Thrown by the graph entry points; its message is the issue's message. */
export class OutsideReaderError extends Error {
  readonly issue: ReaderIssue;

  constructor(issue: ReaderIssue) {
    super(issue.message);
    this.name = "OutsideReaderError";
    this.issue = issue;
  }
}

/** `1 atom`, `0 atoms`, `2 atoms`. */
export function countNoun(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export type OutsideReaderFamily =
  | "MOL text"
  | "V2000 tables"
  | "V2000 properties"
  | "V3000 tables"
  | "V3000 groups and containers"
  | "SD records"
  | "RXN text"
  | "MOL paste"
  | "checked 3D paste"
  | "SDF paste"
  | "RXN paste";

/** Internal refusal for a family the strict reader cannot read yet; later packages remove it. */
export function outsideReaderIncomplete(family: OutsideReaderFamily): ReaderIssue {
  return readerIssue({
    code: "clipboard.outside_reader_incomplete",
    prefix: "MOL paste refused: ",
    detail: `the strict MOL reader cannot read ${family} yet.`
  });
}
