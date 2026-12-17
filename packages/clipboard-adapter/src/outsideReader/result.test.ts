import { describe, expect, it } from "vitest";
import { emptyFrameFacts } from "./result";

describe("emptyFrameFacts", () => {
  it("is all false with empty lists", () => {
    expect(emptyFrameFacts()).toEqual({
      header: false,
      maps: false,
      enhanced: false,
      groupTypes: [],
      queries: false,
      unknownOrder: false,
      multicenter: false,
      z: []
    });
  });

  it("gives a fresh object each time", () => {
    const first = emptyFrameFacts();
    first.groupTypes.push("SRU");
    first.z.push(1);
    expect(emptyFrameFacts().groupTypes).toEqual([]);
    expect(emptyFrameFacts().z).toEqual([]);
  });
});
