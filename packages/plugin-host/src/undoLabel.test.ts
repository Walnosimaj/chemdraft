import { describe, expect, it } from "vitest";
import { pluginUndoLabel } from "./undoLabel";

describe("pluginUndoLabel", () => {
  it("names the plugin once", () => {
    expect(pluginUndoLabel("ChemDraft Assistant", "draw caffeine")).toBe("ChemDraft Assistant: draw caffeine");
  });

  it("keeps a single prefix when the label already carries the plugin's name", () => {
    expect(pluginUndoLabel("ChemDraft Assistant", "ChemDraft Assistant: draw caffeine")).toBe("ChemDraft Assistant: draw caffeine");
    expect(pluginUndoLabel("Direct Writer", "Direct Writer: Direct Writer: Insert")).toBe("Direct Writer: Insert");
  });

  it("prefixes a label that only mentions the name without the separator", () => {
    expect(pluginUndoLabel("Direct Writer", "Direct Writer Insert")).toBe("Direct Writer: Direct Writer Insert");
  });

  it("bounds only the plugin's own text", () => {
    expect(pluginUndoLabel("A", `A: ${"x".repeat(70)}`, 60)).toBe(`A: ${"x".repeat(60)}`);
  });
});
