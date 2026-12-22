import { describe, expect, it } from "vitest";
import { documentSummary, SUMMARY_MAX_BYTES } from "./documentSummary";
import { recordAssistantInsertions } from "./AssistantToolContext";
import { testContext } from "./tools/testContext";
import { dashedSecondLineWriterWarning, type BracketObject } from "@chemdraft/chem-core";

describe("assistant summary", () => {
  it.each(["multiple", "sru"] as const)("declines formula and SMILES for %s groups with a named warning", async bracketUsage => {
    const { context, molecule } = testContext();
    const bracket: BracketObject = { id: "open", type: "bracket", bracketKind: "square", side: "open", pairId: "p", bracketUsage,
      repeatCount: bracketUsage === "multiple" ? 3 : undefined, x: 10, y: 10, width: 10, height: 100, rotation: 0, style: {}, containedObjectIds: [molecule.id] };
    context.getDocument()!.pages[0].objects.push(bracket, { ...bracket, id: "close", side: "close", label: "n", x: 200 });
    const entry = (await documentSummary(context)).objects.find(object => object.id === molecule.id)!;
    expect(entry.warnings).toEqual([expect.stringContaining(bracketUsage === "multiple" ? "multiple group x3" : "repeat unit n")]);
    expect(entry).not.toHaveProperty("formula");
    expect(entry).not.toHaveProperty("smiles");
    expect(context.chemistry.inspectStructure).not.toHaveBeenCalled();
  });
  it("keeps SMILES and formula for a double bond with one dashed line, and says the style is display only", async () => {
    const { context, molecule } = testContext();
    const document = context.getDocument()!;
    document.pages[0]!.objects[0] = { ...molecule, bonds: molecule.bonds.map(bond =>
      ({ ...bond, order: "double" as const, display: { bondStyle: "dashed-second-line" as const } })) };
    context.chemistry.inspectStructure = async () => ({ valid: true as const,
      canonicalSmiles: "C=C", identitySmiles: "C=C", heavyAtoms: 2, formula: "C2H4", warnings: [] });
    const entry = (await documentSummary(context)).objects.find(object => object.id === molecule.id)!;
    expect(entry).toMatchObject({ smiles: "C=C", formula: "C2H4" });
    expect(entry.warnings).toEqual([dashedSecondLineWriterWarning()]);
    // A both-lines-dashed double bond still withholds them, as before.
    document.pages[0]!.objects[0] = { ...molecule, bonds: molecule.bonds.map(bond =>
      ({ ...bond, order: "double" as const, display: { bondStyle: "dashed" as const } })) };
    const bothDashed = (await documentSummary(context)).objects.find(object => object.id === molecule.id)!;
    expect(bothDashed).not.toHaveProperty("smiles");
    expect(bothDashed).not.toHaveProperty("formula");
  });
  it("marks scope from Send plus inserted ids, never the live selection", async () => {
    const { context, molecule, text } = testContext();
    context.getDocument()!.selection.objectIds = [text.id];
    let result = await documentSummary(context);
    expect(result.objects.map(object => [object.id, object.inScope])).toEqual([[molecule.id, true], [text.id, false]]);
    recordAssistantInsertions(context, [text.id]);
    result = await documentSummary(context);
    expect(result.objects.every(object => object.inScope)).toBe(true);
    expect(result.selection.objectIds).toEqual([molecule.id]);
  });
  it("caps objects, text, title, pages and bytes", async () => {
    const { context, text } = testContext(false);
    const document = context.getDocument()!;
    document.title = "Title".repeat(1000);
    document.pages[0]!.objects = Array.from({ length: 501 }, (_, index) => ({ ...text, id: `id_${index}`, text: "caption".repeat(3000) }));
    const result = await documentSummary(context, { maxObjects: 500 });
    expect(result.truncated).toBe(true);
    expect(result.objects.length).toBeLessThan(500);
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(SUMMARY_MAX_BYTES);
    expect(result.counts.text).toBe(501);
    expect(result.objects.every(object => object.inScope === false)).toBe(true);
  });
  it("bounds large page lists and imported selection ids", async () => {
    const { context } = testContext(false);
    const document = context.getDocument()!;
    const page = document.pages[0]!;
    document.pages = Array.from({ length: 400 }, (_, index) => ({ ...page, id: `${index}_${"x".repeat(1000)}`, objects: [] }));
    context.getSelectionAtSend = () => Array.from({ length: 500 }, (_, index) => `${index}_${"id".repeat(500)}`);
    const result = await documentSummary(context);
    expect(result.truncated).toBe(true);
    expect(result.pages.length).toBeLessThan(400);
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(SUMMARY_MAX_BYTES);
  });
  it("enforces the requested object cap and skips chemistry when requested", async () => {
    const { context } = testContext();
    const result = await documentSummary(context, { maxObjects: 1, includeSmiles: false });
    expect(result.objects).toHaveLength(1);
    expect(result.truncated).toBe(true);
    expect(context.chemistry.inspectStructure).not.toHaveBeenCalled();
  });
  it("reports an empty fixed selection", async () => {
    const { context } = testContext(false);
    expect(await documentSummary(context, { objectIds: context.getSelectionAtSend() })).toMatchObject({ empty: true, objects: [] });
  });
  it("returns chemistry failure warnings without inventing SMILES", async () => {
    const { context } = testContext();
    context.chemistry.inspectStructure = async () => ({ valid: false, reason: "RDKit unavailable" });
    const result = await documentSummary(context);
    expect(result.objects[0]).toMatchObject({ warnings: ["RDKit unavailable"] });
    expect(result.objects[0]).not.toHaveProperty("smiles");
  });
});
