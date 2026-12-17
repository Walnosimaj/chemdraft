import { describe, expect, it } from "vitest";
import { formatAlreadyOpenStatus, withAlreadyOpenStatuses } from "./documentOpenStatus";

describe("formatAlreadyOpenStatus", () => {
  it("says the file is already open, by its name only", () => {
    expect(formatAlreadyOpenStatus("Kept.chemdraft")).toBe("Kept.chemdraft is already open");
    expect(formatAlreadyOpenStatus("/Users/me/Drawings/Kept.chemdraft")).toBe("Kept.chemdraft is already open");
    expect(formatAlreadyOpenStatus("C:\\Drawings\\Kept.cdxml")).toBe("Kept.cdxml is already open");
  });

  it("keeps a browser file's name whole, backslash included", () => {
    expect(formatAlreadyOpenStatus("a\\b.chemdraft", { bareName: true })).toBe("a\\b.chemdraft is already open");
    expect(formatAlreadyOpenStatus("a\\b.chemdraft")).toBe("b.chemdraft is already open");
  });
});

describe("withAlreadyOpenStatuses", () => {
  it("leads a failure summary with each already-open file, and leaves a clean batch alone", () => {
    expect(withAlreadyOpenStatuses("Could not open b.txt: bad", ["A.chemdraft is already open"]))
      .toBe("A.chemdraft is already open; Could not open b.txt: bad");
    expect(withAlreadyOpenStatuses("Could not open b.txt: bad", [])).toBe("Could not open b.txt: bad");
    expect(withAlreadyOpenStatuses(undefined, ["A.chemdraft is already open"])).toBeUndefined();
  });
});
