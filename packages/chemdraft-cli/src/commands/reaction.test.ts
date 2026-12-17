import { nativeTextStyleFromObjectStyle } from "@chemdraft/chem-core";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { moleculeInkBounds, planPageSvgRender, planReactionArrowGeometry, reactionArrowInkBounds,
  reactionSchemeDrawingMetrics, representativeMoleculeBondLength, atomLabelHaloWidthPx, planMoleculeAtomLabels } from "@chemdraft/layout-engine";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import * as rdkitAdapter from "@chemdraft/rdkit-adapter";
import { chemicalIdentityMolfile, planReactionLabels, reactionLabelWrapWidthInBonds, stereoPerceptionMolfile, verifyRadicalMarks } from "@chemdraft/document-workflow-core";
import { buildSmilesDocument, canonicalSmiles } from "../document";

import {
  renderReactionScheme,
  runReactionCommand,
  type RenderedReactionScheme
} from "./reaction";

vi.setConfig({ testTimeout: 60_000 });

it.each(["Br[Mg]Br", "Cl[Mg]Br", "O[Mg]Br"])("leaves magnesium salts expanded: %s", async smiles => {
  const rendered = await renderReactionScheme({ reactants: [smiles], products: [], agents: [] });
  const drawn = rendered.document.pages[0]!.objects.find(object => object.type === "molecule")!;
  expect(drawn.atoms.map(atom => atom.element)).toEqual((await buildSmilesDocument(smiles)).molecule.atoms.map(atom => atom.element));
  expect(drawn.atoms).toHaveLength(3);
  expect(drawn.bonds).toHaveLength(2);
  expect(await canonicalSmiles(chemicalIdentityMolfile(drawn), "salt")).toBe(await canonicalSmiles(smiles, "input"));
});

it.each([
  { smiles: "[Na+].[OH-]", labels: ["Na+", "OH-"], condensed: "NaOH" },
  { smiles: "C[Mg]Br", labels: ["Mg", "Br"], condensed: "MgBr" }
])("keeps baseline ordinary-document labels and uses explicit scheme abbreviations: $smiles", async fixture => {
  const plain = (await buildSmilesDocument(fixture.smiles, { style: "document" })).molecule;
  // These are the label outputs on release/1.2-rc 357f3ff6; every real atom/bond still draws.
  expect(planMoleculeAtomLabels(plain).map(plan => plan.label)).toEqual(fixture.labels);
  const scheme = await renderReactionScheme({ reactants: [fixture.smiles], products: [], agents: [] }, { style: "document" });
  const condensed = scheme.document.pages[0]!.objects.find(object => object.type === "molecule")!;
  expect(condensed.atoms.some(atom => atom.element === fixture.condensed)).toBe(true);
  expect(condensed.atoms).toHaveLength(plain.atoms.length - 1);
  expect(planMoleculeAtomLabels(plain).map(plan => plan.label)).toEqual(fixture.labels);
  expect(await canonicalSmiles(chemicalIdentityMolfile(condensed), "explicit label"))
    .toBe(await canonicalSmiles(fixture.smiles, "input"));
});

it("draws NaOH, H2O and BrMg without changing any canonical molecular identity", async () => {
  const inputs = ["[Na+].[OH-]", "O", "Br[Mg]c1ccccc1"];
  for (const [index, smiles] of inputs.entries()) {
    const rendered = await renderReactionScheme({ reactants: [smiles], products: [smiles], agents: [] }, { style: "document" });
    const molecules = rendered.document.pages[0]!.objects.filter(object => object.type === "molecule");
    for (const molecule of molecules) {
      const before = JSON.stringify(molecule);
      const labels = planMoleculeAtomLabels(molecule);
      const texts = labels.map(plan => plan.label);
      expect(texts).toContain(["NaOH", "H2O", "BrMg"][index]);
      if (index === 0) expect(texts).toEqual(["NaOH"]);
      if (index === 2) {
        expect(texts).not.toContain("Br");
        expect(rendered.svg).not.toMatch(/data-bond-id="b0"/);
      }
      expect(JSON.stringify(molecule)).toBe(before);
      expect(await canonicalSmiles(chemicalIdentityMolfile(molecule), "rendered graph"))
        .toBe(await canonicalSmiles(smiles, "original input"));
    }
  }
});

it("keeps the NaOH agent above the arrow with exactly two drawn reactants and one plus", async () => {
  const reactants = ["O=Cc1ccccc1", "CC(C)=O"];
  const products = ["CC(=O)/C=C/c1ccccc1"];
  const rendered = await renderReactionScheme({ reactants, products, agents: ["[Na+].[OH-]"] });
  expect(rendered.reactants).toEqual(reactants);
  expect(rendered.agentTexts).toEqual([expect.objectContaining({ text: "NaOH" })]);
  const objects = rendered.document.pages[0]!.objects;
  expect(objects.filter(object => object.type === "text" && object.text === "+")).toHaveLength(1);
  const molecules = objects.filter(object => object.type === "molecule");
  expect(molecules).toHaveLength(3);
  for (const [index, molecule] of molecules.entries()) {
    expect(await canonicalSmiles(stereoPerceptionMolfile(molecule), "scheme graph"))
      .toBe(await canonicalSmiles([...reactants, ...products][index]!, "input"));
  }
});

let outputDirectory: string;

beforeAll(async () => {
  outputDirectory = await mkdtemp(join(tmpdir(), "chemdraft-reaction-cli-"));
});

afterAll(async () => {
  resetRdkitForTesting();
  await rm(outputDirectory, { recursive: true, force: true });
});

function expectInsideViewBox(
  rendered: RenderedReactionScheme,
  x: number,
  y: number,
  label: string
): void {
  const { viewBox } = rendered;
  expect(x, `${label} x`).toBeGreaterThanOrEqual(viewBox.x - 0.001);
  expect(y, `${label} y`).toBeGreaterThanOrEqual(viewBox.y - 0.001);
  expect(x, `${label} x`).toBeLessThanOrEqual(viewBox.x + viewBox.width + 0.001);
  expect(y, `${label} y`).toBeLessThanOrEqual(viewBox.y + viewBox.height + 0.001);
}

function expectSchemeInsideViewBox(rendered: RenderedReactionScheme): void {
  for (const object of rendered.document.pages[0]?.objects ?? []) {
    expectInsideViewBox(rendered, object.x, object.y, `${object.id} top-left`);
    expectInsideViewBox(
      rendered,
      object.x + object.width,
      object.y + object.height,
      `${object.id} bottom-right`
    );
    if (object.type === "molecule") {
      for (const atom of object.atoms) {
        expectInsideViewBox(rendered, atom.x, atom.y, `${object.id}/${atom.id}`);
      }
      for (const label of planMoleculeAtomLabels(object)) {
        const halo = label.backgroundVisible ? atomLabelHaloWidthPx(label.drawingStyle) / 2 : 0;
        expectInsideViewBox(
          rendered,
          label.anchor.x + label.layout.bounds.x - halo,
          label.anchor.y + label.layout.bounds.y - halo,
          `${object.id}/${label.label} label top-left`
        );
        expectInsideViewBox(
          rendered,
          label.anchor.x + label.layout.bounds.x + label.layout.bounds.width + halo,
          label.anchor.y + label.layout.bounds.y + label.layout.bounds.height + halo,
          `${object.id}/${label.label} label bottom-right`
        );
      }
    }
    if (object.type === "reaction-arrow") {
      if (object.start.kind === "point" && object.start.point) {
        expectInsideViewBox(rendered, object.start.point.x, object.start.point.y, "arrow start");
      }
      if (object.end.kind === "point" && object.end.point) {
        expectInsideViewBox(rendered, object.end.point.x, object.end.point.y, "arrow end");
      }
    }
  }
}

describe("chemdraft reaction", () => {
  it.each([false, true])("emits structured alignment warnings in CLI JSON (timeout: %s)", async timeout => {
    const spy = timeout ? vi.spyOn(rdkitAdapter, "createReactionProductAligner").mockResolvedValue(
      () => ({ matchedAtomCount: 0, warnings: ["timeout"] })) : undefined;
    try {
      const stdout: string[] = [];
      expect(await runReactionCommand(["--rxn", "CC>>CO", "--out", join(outputDirectory, `warning-${timeout}.svg`)],
        { stdout: line => stdout.push(line), stderr: () => undefined })).toBe(0);
      expect(JSON.parse(stdout[0]!).alignmentWarnings).toEqual([
        expect.objectContaining({ code: timeout ? "reaction.alignment_timeout" : "reaction.alignment_skipped",
          component: { role: "product", index: 0 } })
      ]);
    } finally { spy?.mockRestore(); }
  });
  it("uses moderate chemistry-symbol widths for reaction labels shared with MCP", async () => {
    const rendered = await renderReactionScheme("CCO>>CCO", { above: ["⇌≡≈′⁺⁻₂"] });
    const label = rendered.document.pages[0]!.objects.find(object => object.type === "text" && object.text === "⇌≡≈′⁺⁻₂")!;
    expect(label).toMatchObject({ text: "⇌≡≈′⁺⁻₂", width: 71.09, height: 24 });
    expect(rendered.svg).toContain("⇌≡≈′⁺⁻₂");
    expectSchemeInsideViewBox(rendered);
  });
  it("renders repeated labels and caption from flags and batch jobs", async () => {
    const stdout: string[] = [];
    const io = { stdout: (line: string) => stdout.push(line), stderr: () => undefined };
    const out = join(outputDirectory, "labels.svg");
    expect(await runReactionCommand(["--rxn", "CCO>>CCO", "--above", "first", "--above", "second", "--below", "CH2Cl2", "--caption", "note", "--out", out], io)).toBe(0);
    const svg = await readFile(out, "utf8");
    for (const value of ["first", "second", "note"]) expect(svg).toContain(value);
    const jobs = join(outputDirectory, "labels.json");
    await writeFile(jobs, JSON.stringify([{ name: "labels-batch", rxn: "CCO>>CCO", above: ["catalyst"], below: ["solvent"], caption: "batch note" }]));
    expect(await runReactionCommand(["--batch", jobs, "--out-dir", outputDirectory, "--format", "svg"], io)).toBe(0);
    const batchSvg = await readFile(join(outputDirectory, "labels-batch.svg"), "utf8");
    for (const value of ["catalyst", "solvent", "batch note"]) expect(batchSvg).toContain(value);
  });
  it.each([
    { labels: { above: "bad" }, error: 'Batch job 1 "above" must be an array of strings.' },
    { labels: { below: [1] }, error: 'Batch job 1 "below" must be an array of strings.' },
    { labels: { caption: [] }, error: 'Batch job 1 "caption" must be a string.' },
    { labels: { above: ["x".repeat(2001)] }, error: 'Batch job 1 "above" + Batch job 1 "below" + Batch job 1 "caption" + Batch job 1 "conditions" exceeds the 2000 character combined limit.' },
    { labels: { above: Array(7).fill("x") }, error: 'Batch job 1 "above" exceeds the 6 entry limit.' },
    { labels: { below: Array(7).fill("x") }, error: 'Batch job 1 "below" exceeds the 6 entry limit.' },
    { labels: { caption: "x".repeat(301) }, error: 'Batch job 1 "caption" exceeds the 300 character limit.' },
    { labels: { caption: "" }, error: 'Batch job 1 "caption" must be non-empty (1–300 characters).' },
    { labels: { above: ["x".repeat(900)], below: ["x".repeat(900)], caption: "x".repeat(100), conditions: "x".repeat(101) }, error: 'Batch job 1 "above" + Batch job 1 "below" + Batch job 1 "caption" + Batch job 1 "conditions" exceeds the 2000 character combined limit.' }
  ])("rejects invalid batch labels: $error", async ({ labels, error }) => {
    const jobs = join(outputDirectory, "invalid-labels.json");
    await writeFile(jobs, JSON.stringify([{ name: "bad", rxn: "CCO>>CCO", ...labels }]));
    const stderr: string[] = [];
    expect(await runReactionCommand(["--batch", jobs, "--out-dir", outputDirectory], { stdout: () => undefined, stderr: line => stderr.push(line) })).toBe(2);
    expect(stderr).toContain(`Error: ${error}`);
  });
  it.each(["--above", "--below", "--conditions", "--caption"])("rejects oversized %s input with its limit", async (flag) => {
    const limit = flag === "--caption" ? 300 : 2000;
    const stderr: string[] = [];
    expect(await runReactionCommand(["--rxn", "CCO>>CCO", flag, "x".repeat(limit + 1), "--out", join(outputDirectory, "large.svg")], { stdout: () => undefined, stderr: line => stderr.push(line) })).toBe(2);
    expect(stderr[0]).toContain(flag);
    expect(stderr[0]).toContain(`${limit} character`);
    expect(stderr[0]).toContain("limit");
  });
  it.each(["--above", "--below"])("rejects more than six %s entries", async (flag) => {
    const stderr: string[] = [];
    expect(await runReactionCommand(["--rxn", "CCO>>CCO", ...Array(7).fill([flag, "x"]).flat(), "--out", join(outputDirectory, "count.svg")], { stdout: () => undefined, stderr: line => stderr.push(line) })).toBe(2);
    expect(stderr).toContain(`Error: ${flag} exceeds the 6 entry limit.`);
  });
  it.each(["", " \t"])("rejects an empty caption %j", async (caption) => {
    const stderr: string[] = [];
    expect(await runReactionCommand(["--rxn", "CCO>>CCO", "--caption", caption, "--out", join(outputDirectory, "caption.svg")], { stdout: () => undefined, stderr: line => stderr.push(line) })).toBe(2);
    expect(stderr).toContain("Error: --caption must be non-empty (1–300 characters).");
  });
  it("caps combined labels including legacy conditions and inherited batch defaults", async () => {
    const stderr: string[] = [];
    const io = { stdout: () => undefined, stderr: (line: string) => stderr.push(line) };
    const args = ["--above", "x".repeat(900), "--below", "x".repeat(900), "--caption", "x".repeat(100)];
    expect(await runReactionCommand(["--rxn", "CCO>>CCO", ...args, "--conditions", "x".repeat(101), "--out", join(outputDirectory, "combined.svg")], io)).toBe(2);
    expect(stderr).toContain("Error: --above + --below + --caption + --conditions exceeds the 2000 character combined limit.");
    const jobs = join(outputDirectory, "combined.json");
    await writeFile(jobs, JSON.stringify([{ name: "combined", rxn: "CCO>>CCO", conditions: "x".repeat(101) }]));
    stderr.length = 0;
    expect(await runReactionCommand(["--batch", jobs, "--out-dir", outputDirectory, ...args], io)).toBe(2);
    expect(stderr).toContain('Error: Batch job "combined" above + Batch job "combined" below + Batch job "combined" caption + Batch job "combined" conditions exceeds the 2000 character combined limit.');
  });
  it("wraps labels at the shared 8.5-bond width without splitting a quantity from its unit", async () => {
    const above = "Pd(OAc)2 (5 mol %), SPhos, K3PO4, toluene, 0.25 M, then 80 °C, 12 h";
    const below = "CH2Cl2 then 1.2 equiv NaBH4 in MeOH at 0 °C for 30 min";
    const rendered = await renderReactionScheme("CCO>>CCO", { above: [above], below: [below] });
    const objects = rendered.document.pages[0]!.objects;
    const bondLength = representativeMoleculeBondLength(objects.find(object => object.type === "molecule")!)!;
    // The stored text is exactly the wrapped lines joined by "\n"; each break drops the single space it fell on,
    // as release 1.2.2 already did. Compare the exact stored strings, not a newline-to-space round trip.
    const storedAbove = "Pd(OAc)2 (5 mol %), SPhos, K3PO4,\ntoluene, 0.25 M, then 80 °C, 12 h";
    const storedBelow = "CH2Cl2 then 1.2 equiv NaBH4 in\nMeOH at 0 °C for 30 min";
    const texts = objects.filter(object => object.type === "text");
    expect(texts.filter(object => object.text === storedAbove)).toHaveLength(1);
    expect(texts.filter(object => object.text === storedBelow)).toHaveLength(1);
    const [aboveLabel, belowLabel] = [storedAbove, storedBelow].map(stored => texts.find(object => object.text === stored)!);
    if (aboveLabel?.type !== "text" || belowLabel?.type !== "text") return;
    const textStyle = nativeTextStyleFromObjectStyle(aboveLabel.style);
    const plan = (width: number) => planReactionLabels({ above: [above], below: [below], textStyle,
      bondLength: bondLength * width / reactionLabelWrapWidthInBonds, arrowKind: "forward" });
    // The CLI writes exactly what document-workflow-core plans.
    expect([aboveLabel.text, belowLabel.text]).toEqual([plan(8.5).above!.text, plan(8.5).below!.text]);
    // The former 10-bond width kept "MeOH at" on the first line.
    expect(plan(10).below!.text).toBe("CH2Cl2 then 1.2 equiv NaBH4 in MeOH at\n0 °C for 30 min");
    for (const label of [aboveLabel, belowLabel]) {
      const lines = label.text.split("\n");
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        const width = planReactionLabels({ above: [line], below: [], textStyle, bondLength: 1e6, arrowKind: "forward" })
          .above!.size.contentWidth;
        expect(width).toBeLessThanOrEqual(reactionLabelWrapWidthInBonds * bondLength + 0.001);
      }
    }
    for (const unit of ["5 mol %", "0.25 M", "80 °C", "12 h", "1.2 equiv", "0 °C", "30 min"]) {
      expect(`${aboveLabel.text}\n${belowLabel.text}`).toContain(unit);
    }
    expectSchemeInsideViewBox(rendered);
  });
  it("crops the SVG around above, below and caption blocks", async () => {
    const rendered = await renderReactionScheme("CCO>>CCO", {
      above: ["1. NaBH4, MeOH", "2. H3O+"], below: ["CH2Cl2", "−20 °C", "4 h"], caption: "A note beneath the complete reaction scheme."
    });
    const labels = rendered.document.pages[0]!.objects.filter(object => object.type === "text");
    expect(labels).toHaveLength(3);
    expectSchemeInsideViewBox(rendered);
    const svgViewBox = /viewBox="([^"]+)"/.exec(rendered.svg)![1].split(/\s+/).map(Number);
    const expected = [rendered.viewBox.x, rendered.viewBox.y, rendered.viewBox.width, rendered.viewBox.height];
    svgViewBox.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 3));
  });
  it("renders esterification as one cropped scheme with molecule, arrow, plus, and condition objects", async () => {
    const rendered = await renderReactionScheme(
      "CC(=O)O.OCC>OS(=O)(=O)O>CC(=O)OCC",
      { conditions: "heat" }
    );
    const objects = rendered.document.pages[0]!.objects;

    expect(objects.filter((object) => object.type === "molecule")).toHaveLength(3);
    expect(objects.filter((object) => object.type === "reaction-arrow")).toHaveLength(1);
    expect(objects.filter((object) => object.type === "text" && object.text === "+")).toHaveLength(1);
    expect(objects.filter((object) =>
      object.type === "text" && object.text === "H2SO4, heat"
    )).toHaveLength(1);
    // Formula counts are split into subscript tspans, while the text object retains the input.
    const label = objects.find(object => object.type === "text" && object.text === "H2SO4, heat")!;
    expect(label.type === "text" && label.spans.map(span => [span.text, span.script])).toEqual([
      ["H", "normal"], ["2", "subscript"], ["SO", "normal"], ["4", "subscript"], [", heat", "normal"]
    ]);
    expect([...rendered.svg.matchAll(/<tspan\b[^>]*dy="5\.6"[^>]*font-size="10\.08px"[^>]*>([^<]*)<\/tspan>/g)].map(match => match[1])).toEqual(["2", "4"]);
    expect(rendered.agentTexts).toEqual([{
      smiles: "OS(=O)(=O)O",
      text: "H2SO4",
      source: "formula",
      hillFormula: "H2O4S"
    }]);
    expectSchemeInsideViewBox(rendered);
  });

  it("keeps ionic charge on agent formulas and writes carbon-free formulas in conventional order", async () => {
    const rendered = await renderReactionScheme(
      "CC(=O)O.OCC>[O-]S(=O)(=O)O.Cl.[OH-].[Na+].[NH4+].[O-]S(=O)(=O)[O-].Br.F.N>CC(=O)OCC"
    );
    expect(rendered.agentTexts.map((agent) => [agent.smiles, agent.text, agent.hillFormula])).toEqual([
      ["[O-]S(=O)(=O)O", "HSO4⁻", "HO4S"],
      ["Cl", "HCl", "ClH"],
      ["[OH-]", "OH⁻", "HO"],
      ["[Na+]", "Na⁺", "Na"],
      ["[NH4+]", "NH4⁺", "H4N"],
      ["[O-]S(=O)(=O)[O-]", "SO4²⁻", "O4S"],
      ["Br", "HBr", "BrH"],
      ["F", "HF", "FH"],
      ["N", "NH3", "H3N"]
    ]);
    expect(rendered.agentTexts.every((agent) => agent.source === "formula")).toBe(true);
    // Formula subscripts and line wrapping split the SVG text into separate tspans.
    expect(rendered.conditions).toBe("HSO4⁻, HCl, OH⁻, Na⁺, NH4⁺, SO4²⁻, HBr, HF, NH3");
    const label = rendered.document.pages[0]!.objects.find(object => object.type === "text" && object.text.startsWith("HSO4⁻"))!;
    expect(label.type).toBe("text");
    if (label.type !== "text") throw new Error("Missing charged-agent label");
    let offset = 0;
    const scripts = label.spans.flatMap(span => {
      const start = offset;
      offset += span.text.length;
      return span.script === "normal" ? [] : [{ text: span.text, script: span.script, offset: start }];
    });
    expect(scripts).toEqual([
      { text: "4", script: "subscript", offset: label.text.indexOf("HSO4") + 3 },
      { text: "4", script: "subscript", offset: label.text.indexOf("NH4") + 2 },
      { text: "4", script: "subscript", offset: label.text.indexOf("SO4²⁻") + 2 },
      { text: "3", script: "subscript", offset: label.text.indexOf("NH3") + 2 }
    ]);
    expect([...rendered.svg.matchAll(/<tspan\b[^>]*dy="5\.6"[^>]*font-size="10\.08px"[^>]*>([^<]*)<\/tspan>/g)].map(match => match[1])).toEqual(["4", "4", "4", "3"]);
  }, 60_000);

  it("labels the reviewer's bisulfate and HCl agents with charge and H-first order", async () => {
    const rendered = await renderReactionScheme("CC(=O)O.OCC>[O-]S(=O)(=O)O.Cl>CC(=O)OCC");
    expect(rendered.agentTexts.map((agent) => agent.text)).toEqual(["HSO4⁻", "HCl"]);
  }, 60_000);

  it("writes inorganic salts cation-first while retaining conventional anion order", async () => {
    const agents = [
      "[Na+].[BH4-]",
      "O=C([O-])[O-].[K+].[K+]",
      "[Na+].[OH-]",
      "[Na]O",
      "[Na+].[C-]#N",
      "[Li+].[AlH4-]",
      "[Na+].O=C([O-])O",
      "[K+].[O-][Mn](=O)(=O)=O",
      "O=S(=O)([O-])[O-].[Na+].[Na+]",
      "[NH4+].[Cl-]",
      "CCN(CC)CC",
      "Cl",
      "OS(=O)(=O)O",
      "O=S(=O)(O)[O-]",
      "O=S(=O)([O-])[O-]",
      "[Na+]"
    ];
    const rendered = await renderReactionScheme({
      reactants: ["CCO"],
      agents,
      products: ["CC=O"]
    });

    expect(rendered.agentTexts.map((agent) => agent.text)).toEqual([
      "NaBH4", "K2CO3", "NaOH", "NaOH", "NaCN", "LiAlH4", "NaHCO3", "KMnO4",
      "Na2SO4", "NH4Cl", "C6H15N", "HCl", "H2SO4", "HSO4⁻", "SO4²⁻", "Na⁺"
    ]);
  });

  it("places retrosynthesis targets left of the arrow and precursors right", async () => {
    const rendered = await renderReactionScheme("CCO>>CC=O", { arrow: "retrosynthesis" });
    const objects = rendered.document.pages[0]!.objects;
    const arrow = objects.find((object) => object.type === "reaction-arrow");
    const molecules = objects.filter((object) => object.type === "molecule");
    const product = molecules.find((molecule) => molecule.bonds.some((bond) => bond.order === "double"));
    const reactant = molecules.find((molecule) => molecule.bonds.every((bond) => bond.order !== "double"));
    const minX = (molecule: NonNullable<typeof product>) => Math.min(...molecule.atoms.map((atom) => atom.x));

    expect(arrow?.start.kind).toBe("point");
    expect(arrow?.end.kind).toBe("point");
    expect(product).toBeDefined();
    expect(reactant).toBeDefined();
    expect(minX(product!)).toBeLessThan(arrow!.start.point!.x);
    expect(minX(reactant!)).toBeGreaterThan(arrow!.end.point!.x);
  });

  it("fails invalid and radical agents by naming the agent SMILES", async () => {
    const tempo = "CC1(C)CCCC(C)(C)N1[O]";
    const outputs: Record<string, string> = { "not-a-smiles": "bad-agent.svg", "[CH3]": "radical-agent.svg", [tempo]: "tempo-agent.svg" };
    for (const agent of ["not-a-smiles", "[CH3]", tempo]) {
      const out = join(outputDirectory, outputs[agent]!);
      const stdout: string[] = [];
      const code = await runReactionCommand(
        ["--reactant", "CCO", "--agent", agent, "--product", "CC=O", "--out", out],
        { stdout: (line) => stdout.push(line), stderr: () => undefined }
      );
      expect(code).toBe(1);
      expect(stdout).toHaveLength(1);
      const line = JSON.parse(stdout[0]!);
      expect(line.ok).toBe(false);
      if (agent === "not-a-smiles") expect(line.error).toContain(agent);
      else {
        expect(line.error).toBe(`Reaction agent "${agent}" is a radical. ChemDraft cannot yet show a radical above the reaction arrow; ` +
          "give it as a reactant or product, or name it in the conditions text.");
      }
      if (agent === tempo) await expect(readFile(out)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("rejects out-of-range reaction widths before rendering batch jobs", async () => {
    const jobsPath = join(outputDirectory, "too-wide-reaction.json");
    await writeFile(jobsPath, JSON.stringify([
      { name: "too-wide", rxn: "CCO>>CC=O", width: 5000 }
    ]));
    const stdout: string[] = [];
    const code = await runReactionCommand(
      ["--batch", jobsPath, "--out-dir", join(outputDirectory, "too-wide-reactions")],
      { stdout: (line) => stdout.push(line), stderr: () => undefined }
    );
    expect(code).toBe(2);
    expect(stdout).toEqual([]);
  });

  it("keeps a charged product's complete label boxes inside the reaction viewBox", async () => {
    const rendered = await renderReactionScheme("CCO>>[NH3+]CCCCCCCCC[NH3+]");
    expect(rendered.svg).toContain("NH3+");
    expectSchemeInsideViewBox(rendered);
  });

  it("preserves a dot-joined salt as one molecule object with repeated role flags", async () => {
    const salt = "[Na+].[O-]C(=O)C";
    const rendered = await renderReactionScheme({
      reactants: [salt],
      agents: [],
      products: ["CC(=O)O"]
    });
    const molecules = rendered.document.pages[0]!.objects.filter((object) => object.type === "molecule");
    expect(rendered.reactants).toEqual([salt]);
    expect(molecules).toHaveLength(2);
    expect(molecules[0]!.atoms).toHaveLength(5);

    const output = join(outputDirectory, "salt.svg");
    const stdout: string[] = [];
    expect(await runReactionCommand([
      "--reactant", salt,
      "--product", "CC(=O)O",
      "--out", output
    ], { stdout: (line) => stdout.push(line), stderr: () => undefined })).toBe(0);
    expect(JSON.parse(stdout[0]!)).toMatchObject({ reactants: [salt], products: ["CC(=O)O"] });
  });

  it("uses the requested equilibrium arrow kind", async () => {
    const output = join(outputDirectory, "equilibrium.svg");
    const stdout: string[] = [];
    const code = await runReactionCommand(
      ["--rxn", "CCO>>CC=O", "--out", output, "--arrow", "equilibrium"],
      { stdout: (line) => stdout.push(line), stderr: () => undefined }
    );

    expect(code).toBe(0);
    expect(JSON.parse(stdout[0]!)).toMatchObject({ ok: true, arrow: "equilibrium", out: output });
    expect(await readFile(output, "utf8")).toContain('data-arrow-kind="equilibrium"');
  });

  it("uses a 1000 px default width for PNG reaction schemes", async () => {
    const output = join(outputDirectory, "default-width.png");
    expect(await runReactionCommand(
      ["--rxn", "CCO>>CC=O", "--out", output],
      { stdout: () => undefined, stderr: () => undefined }
    )).toBe(0);
    const png = await readFile(output);
    const width = png.readUInt32BE(16);
    expect(width).toBe(1000);
  });

  it("returns exit 2 when reaction SMILES does not have two separators", async () => {
    const stderr: string[] = [];
    const code = await runReactionCommand(
      ["--rxn", "CCO", "--out", join(outputDirectory, "invalid.svg")],
      { stdout: () => undefined, stderr: (line) => stderr.push(line) }
    );

    expect(code).toBe(2);
    expect(stderr.join("\n")).toContain('exactly two ">" separators');
  });

  it("fails a radical component without a stack trace and names its SMILES", async () => {
    const stdout: string[] = [];
    const out = join(outputDirectory, "radical.svg");
    const code = await runReactionCommand(
      ["--rxn", "[CH]>>C", "--out", out],
      { stdout: (line) => stdout.push(line), stderr: () => undefined }
    );

    expect(code).toBe(1);
    expect(stdout).toHaveLength(1);
    expect(JSON.parse(stdout[0]!)).toMatchObject({
      ok: false,
      error: 'Unable to render reaction component SMILES "[CH]": Atom 1 carries 3 radical electrons; ChemDraft can draw at most two unpaired electrons on one atom.'
    });
    await expect(readFile(out)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each(["forward", "retrosynthesis"] as const)("keeps TEMPO and benzyl dots with their %s components", async arrow => {
    const reactants = ["CC1(C)CCCC(C)(C)N1[O]", "Cc1ccccc1"];
    const products = ["CC1(C)CCCC(C)(C)N1O", "[CH2]c1ccccc1"];
    const result = await renderReactionScheme(`${reactants.join(".")}>>${products.join(".")}`, { arrow });
    const { objects } = result.document.pages[0]!;
    const molecules = objects.filter(object => object.type === "molecule");
    const dots = objects.flatMap(object => object.type === "electron-mark" && object.markKind === "radical-dot" ? [object] : []);
    const inputs = arrow === "forward" ? [...reactants, ...products] : [...products, ...reactants];
    expect(molecules.map(molecule => molecule.id)).toEqual([
      "mol_reaction_001", "mol_reaction_002", "mol_reaction_003", "mol_reaction_004"
    ]);
    expect(dots).toHaveLength(2);
    expect(result.svg.match(/data-mark-kind="radical-dot"/g)).toHaveLength(2);
    for (const [index, molecule] of molecules.entries()) {
      const smiles = inputs[index]!;
      expect(await canonicalSmiles(chemicalIdentityMolfile(molecule), "drawn"))
        .toBe(await canonicalSmiles(smiles, "input"));
      verifyRadicalMarks(molecule, objects);
      if (smiles === reactants[0] || smiles === products[1]) {
        const atom = molecule.atoms.find(atom => atom.markRadicals === 1)!;
        expect(atom.element).toBe(smiles === reactants[0] ? "O" : "C");
        expect(dots.find(dot => dot.anchor.objectId === molecule.id)).toMatchObject({
          id: `${molecule.id}_${atom.id}_radical_1`,
          anchor: { kind: "atom", objectId: molecule.id, atomId: atom.id },
          atomAssociation: "explicit"
        });
      }
    }
  });

  it("places a plus text object between multiple products", async () => {
    const rendered = await renderReactionScheme("CCO>>CC=O.O");
    const plusSigns = rendered.document.pages[0]!.objects.filter((object) =>
      object.type === "text" && object.text === "+"
    );

    expect(rendered.products).toEqual(["CC=O", "O"]);
    expect(plusSigns).toHaveLength(1);
  });
});

describe("reaction scheme geometry and chemical identity", () => {
  it.each([
    { name: "aspirin", reactants: ["OC(=O)c1ccccc1O", "CC(=O)OC(C)=O"],
      products: ["CC(=O)Oc1ccccc1C(=O)O", "CC(=O)O"], above: ["H2SO4"], below: ["85 °C, 15 min"] },
    { name: "three reactants", reactants: ["O=Cc1ccccc1", "CC(C)=O", "[Na+].[OH-]"],
      products: ["CC(=O)/C=C/c1ccccc1"], above: ["H2O"], below: ["room temperature, 30 min"] }
  ])("uses measured ink gaps and a common centre line: $name", async fixture => {
    const rendered = await renderReactionScheme({ ...fixture, agents: [] }, { style: "document",
      above: fixture.above, below: fixture.below });
    const objects = rendered.document.pages[0]!.objects;
    const molecules = objects.filter(o => o.type === "molecule");
    const arrow = objects.find(o => o.type === "reaction-arrow")!;
    const pluses = objects.filter(o => o.type === "text" && o.text === "+");
    const start = arrow.start.point!, end = arrow.end.point!;
    const bounds = molecules.map(moleculeInkBounds);
    const bondLength = representativeMoleculeBondLength(molecules[0]!)!;
    const expectedGap = 1.25 * bondLength;
    const arrowInk = reactionArrowInkBounds(arrow.arrowKind, end.x - start.x, Number(arrow.style.strokeWidth));
    const ordered = [...bounds, ...pluses, { ...arrowInk, x: start.x + arrowInk.x, y: start.y + arrowInk.y }]
      .sort((a, b) => a.x - b.x);
    ordered.slice(1).forEach((b, i) => {
      const a = ordered[i]!;
      expect(Math.abs(b.x - a.x - a.width - expectedGap)).toBeLessThan(0.5);
    });
    bounds.forEach(b => expect(Math.abs(b.y + b.height / 2 - start.y)).toBeLessThan(0.01));
    const drawing = reactionSchemeDrawingMetrics(molecules[0]!);
    pluses.forEach(plus => {
      expect(plus.y + plus.height / 2).toBeCloseTo(start.y, 6);
      expect(plus.width).toBeGreaterThanOrEqual(drawing.fontSizePx * 0.9);
      expect(plus.style.strokeWidth).toBe(drawing.strokeWidth);
      const strokes = planPageSvgRender(rendered.document.pages[0]!).fragments
        .filter(f => f.attrs["data-object-id"] === plus.id && f.tag === "line");
      expect(strokes).toHaveLength(2);
    });
    const labelPlan = planReactionLabels({ above: fixture.above, below: fixture.below,
      textStyle: nativeTextStyleFromObjectStyle(objects.find(o => o.type === "text" && o.text !== "+")!.style),
      bondLength, arrowKind: "forward" });
    expect(end.x - start.x).toBeGreaterThanOrEqual(labelPlan.arrowLength - 0.001);
    expect(end.x - start.x).toBeGreaterThanOrEqual(3 * bondLength - 0.001);
    const geometry = planReactionArrowGeometry("forward", start, end);
    expect(geometry.lines[0]!.end.x).toBeLessThan(end.x - Number(arrow.style.strokeWidth) / 2);
    expect(geometry.lines[0]!.end.x).toBeGreaterThan(geometry.heads[0]!.points[1]!.x);
    const inputs = [...fixture.reactants, ...fixture.products];
    for (let i = 0; i < molecules.length; i++) {
      expect(await canonicalSmiles(chemicalIdentityMolfile(molecules[i]!), "placed molecule"))
        .toBe(await canonicalSmiles(inputs[i]!, "input"));
    }
    expect(rendered.alignmentWarnings.map(warning => [warning.code, warning.component.index])).toEqual(
      fixture.name === "aspirin" ? [["reaction.alignment_skipped", 1]] : []);
    if (fixture.name === "aspirin") {
      // The salicylate query disambiguates the six symmetry-equivalent ring matches using both
      // substituents; testing an unconstrained benzene query could hide a reversed core.
      const rdkit = await ensureRdkit() as unknown as {
        get_mol(value: string): { get_substruct_match(query: unknown): string; delete(): void };
      };
      const query = rdkit.get_mol(fixture.reactants[0]!);
      const handles = [rdkit.get_mol(stereoPerceptionMolfile(molecules[0]!)),
        rdkit.get_mol(stereoPerceptionMolfile(molecules[2]!))];
      try {
        const points = handles.map((handle, i) => {
          const indices = (JSON.parse(handle.get_substruct_match(query)) as { atoms: number[] }).atoms;
          return indices.slice(3, 9).map(index => molecules[i === 0 ? 0 : 2]!.atoms[index]!);
        });
        const deltas = points[0]!.map((a, i) => ({ x: points[1]![i]!.x - a.x, y: points[1]![i]!.y - a.y }));
        const dx = deltas.reduce((s, d) => s + d.x, 0) / 6, dy = deltas.reduce((s, d) => s + d.y, 0) / 6;
        const rmsd = Math.sqrt(deltas.reduce((s, d) => s + (d.x - dx) ** 2 + (d.y - dy) ** 2, 0) / 6);
        expect(rmsd).toBeLessThan(0.15);
      } finally { handles.forEach(h => h.delete()); query.delete(); }
    }
  });

  it("preserves tetrahedral stereo when aligning a substituted ring product", async () => {
    const reactant = "OC[C@H](O)c1ccccc1", product = "CC(=O)OC[C@H](O)c1ccccc1";
    const rendered = await renderReactionScheme({ reactants: [reactant], agents: [], products: [product] });
    const molecule = rendered.document.pages[0]!.objects.filter(o => o.type === "molecule")[1]!;
    expect(await canonicalSmiles(stereoPerceptionMolfile(molecule), "aligned product"))
      .toBe(await canonicalSmiles(product, "input"));
    expect(rendered.warnings.filter(w => w.includes("orientation"))).toEqual([]);
  });


});
