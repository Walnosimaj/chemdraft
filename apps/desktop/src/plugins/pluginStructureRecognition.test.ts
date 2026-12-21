import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { PluginRecognitionResultSchema, type PluginCommandContext, type PluginProvidedImage } from "@chemdraft/plugin-api";
import { PluginHost, rebasePluginPatch } from "@chemdraft/plugin-host";
import { describe, expect, it, vi } from "vitest";

import { createPhase4Document, normalizeCommittedDocument } from "../documentWorkflow";
import { previewAcceptedPluginProposal, refreshPluginPatchChemistry } from "./applyPluginDocumentPatch";
import { preparePluginStructureRecognition, recognitionEngineWarnings } from "./pluginStructureRecognition";
import { desktopWriteInspectionContext, inspectMolecule, inspectSmiles } from "./requestWrites/structureIdentity";
import type { StructureRecognitionOutcome } from "./structureRecognitionEngine";

// An injected validator no longer turns the stereo check off: it reads with the app's RDKit, reached
// through the app's own loader with only the WASM source swapped for the Node one.
vi.mock("../rdkitWasmLoader", async () => {
  const { installRealRdkitModuleLoader } = await import("@chemdraft/rdkit-adapter/testing");
  return { registerRdkitWasmLoader: vi.fn(() => installRealRdkitModuleLoader()) };
});

const molfile = [
  "Recognized carbon monoxide",
  "  MolScribe",
  "",
  "  2  1  0  0  0  0            999 V2000",
  "   -0.7500    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    0.7500    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  2  0  0  0  0",
  "M  END"
].join("\n");

const outcome: Extract<StructureRecognitionOutcome, { status: "recognized" }> = {
  status: "recognized",
  smiles: "C=O",
  molfile,
  confidence: 0.91,
  atoms: [
    { index: 0, symbol: "C", x: -0.75, y: 0, confidence: 0.9 },
    { index: 1, symbol: "O", x: 0.75, y: 0, confidence: 0.92 }
  ],
  bonds: [{ begin: 0, end: 1, bondType: "double", confidence: 0.89 }],
  agreement: { runs: 5, agreeing: 5, invalidRuns: 0, scalesPx: [800, 900, 1000, 1100, 1200] },
  elapsedMs: 80,
  engine: { name: "MolScribe", molscribeCommit: "abc123", modelSha256: "a".repeat(64) }
};

const image = {
  mediaType: "image/png" as const,
  bytes: new Uint8Array([137, 80, 78, 71]),
  width: 120,
  height: 80,
  source: "file" as const,
  fileName: "structure.png"
};

describe("preparePluginStructureRecognition", () => {
  it("reuses native MOL import to build an editable proposal at the page center", async () => {
    const document = createPhase4Document();
    const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));

    const prepared = await preparePluginStructureRecognition(outcome, image, document, validate);

    expect(validate).toHaveBeenCalledWith({ format: "molfile-v2000", value: molfile });
    expect(prepared.status).toBe("recognized");
    if (prepared.status !== "recognized") throw new Error("expected recognized result");
    expect(prepared.result.sourceImageRef).toBe("data:image/png;base64,iVBORw==");
    expect(prepared.result.proposedPatch?.patch).toMatchObject({
      op: "addObject",
      pageId: document.pages[0]!.id,
      object: {
        type: "molecule",
        structure: molfile,
        structureFormat: "molfile-v2000",
        style: { source: "molscribe-ocsr" }
      }
    });
  });

  it("omits missing atom and bond scores instead of rejecting the result, and says they are missing", async () => {
    const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
    const partial: typeof outcome = {
      ...outcome,
      confidence: null,
      atoms: [
        { index: 0, symbol: "C", x: null, y: null, confidence: null },
        { index: 1, symbol: "O", x: 0.75, y: 0, confidence: 0.92 }
      ],
      bonds: [{ begin: 0, end: 1, bondType: "double", confidence: null }]
    };

    const prepared = await preparePluginStructureRecognition(partial, image, createPhase4Document(), validate);

    if (prepared.status !== "recognized") throw new Error("expected recognized result");
    // The SDK's own schema is what the host parses the result with, after keeping `hostReview` for
    // itself; it must accept the rest.
    const { hostReview, ...pluginFacing } = prepared;
    expect(hostReview).toEqual({ confidenceTier: "missing" });
    expect(PluginRecognitionResultSchema.safeParse(pluginFacing).success).toBe(true);
    expect(prepared.result.atomConfidence).toEqual([{ id: "1", confidence: 0.92 }]);
    expect(prepared.result.bondConfidence).toEqual([]);
    const missing = prepared.result.warnings.find((warning) => warning.code === "recognition.missing_confidence");
    expect(missing?.message).toContain("2 of 3");
    expect(prepared.result.proposedPatch?.warnings).toContainEqual(missing);
  });

  it("adds no missing-confidence warning when every atom and bond is scored", async () => {
    const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
    const prepared = await preparePluginStructureRecognition(outcome, image, createPhase4Document(), validate);
    if (prepared.status !== "recognized") throw new Error("expected recognized result");
    expect(prepared.result.warnings.map((warning) => warning.code)).not.toContain("recognition.missing_confidence");
  });

  it("tells the reviewer about radicals and isotope labels the native drawing cannot show", async () => {
    const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
    const labelled = { ...outcome, molfile: molfile.replace("M  END", "M  RAD  1   1   2\nM  ISO  1   2  18\nM  END") };

    const prepared = await preparePluginStructureRecognition(labelled, image, createPhase4Document(), validate);

    if (prepared.status !== "recognized") throw new Error("expected recognized result");
    expect(prepared.result.proposedPatch?.warnings.map((warning) => warning.code)).toEqual([
      "import.radicals_not_drawn",
      "import.isotopes_not_drawn"
    ]);
  });

  // The proposal is one addObject patch, which cannot carry radical-dot marks, so a radical or a stated
  // hydrogen count the shared MOL import now reads is deliberately not applied here: the drawn
  // chemistry is what it was before, and the reviewer is told (AGENTS.md section 7).
  describe("radicals and stated hydrogen counts in a recognized molfile", () => {
    const atomLine = (x: number, symbol: string, extra: { charge?: number; valence?: number } = {}) =>
      `${x.toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)} ${symbol.padEnd(3)} 0` +
      `${String(extra.charge ?? 0).padStart(3)}  0  0  0${String(extra.valence ?? 0).padStart(3)}  0  0  0  0  0  0`;
    const build = (second: { charge?: number; valence?: number }, props: string[] = []) => [
      "Recognized ethanol-like", "  MolScribe", "", "  2  1  0  0  0  0            999 V2000",
      atomLine(-0.75, "C"), atomLine(0.75, "O", second), "  1  2  1  0  0  0  0", ...props, "M  END"
    ].join("\n");
    const recognize = async (text: string) => {
      const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
      const prepared = await preparePluginStructureRecognition({ ...outcome, molfile: text }, image, createPhase4Document(), validate);
      if (prepared.status !== "recognized") throw new Error("expected recognized result");
      const patch = prepared.result.proposedPatch!;
      return { object: (patch.patch as unknown as { object: MoleculeObject }).object, warnings: patch.warnings };
    };

    it.each([
      ["V2000 charge code 4", build({ charge: 4 })],
      ["M  RAD", build({}, ["M  RAD  1   2   2"])]
    ])("%s: the proposal is drawn closed-shell as before, with a warning that names the atom", async (_name, text) => {
      const plain = await recognize(build({}));
      const { object, warnings } = await recognize(text);
      expect(object.atoms.every((atom) => atom.markRadicals === undefined && atom.hydrogenCount === undefined)).toBe(true);
      expect(object.chemistry).toEqual(plain.object.chemistry);
      expect(object.structure).toBe(text);
      expect(warnings.map((warning) => warning.code)).toEqual(["import.radicals_not_drawn"]);
      expect(warnings[0]!.message).toMatch(/atom 2 \(O\)/);
    });

    it("a stated count that differs from the derived one is not applied to the drawing, and is named", async () => {
      const plain = await recognize(build({}));
      const { object, warnings } = await recognize(build({ valence: 1 }));
      expect(object.atoms.every((atom) => atom.hydrogenCount === undefined)).toBe(true);
      expect(object.chemistry).toEqual(plain.object.chemistry);
      expect(warnings.map((warning) => warning.code)).toEqual(["import.hydrogen_counts_not_drawn"]);
      expect(warnings[0]!.message).toMatch(/atom 2 \(O\)/);
    });

    it("names a stated count in the words paste uses: what ChemDraft derives, or why a label cannot carry it", async () => {
      const { warnings } = await recognize(build({ valence: 1 }));
      expect(warnings[0]!.message).toContain("atom 2 (O) states 0 hydrogens, ChemDraft derives 1");
      expect(warnings[0]!.message).not.toContain("derives differently");
      const generic = (await recognize(build({ valence: 3 }).replace(" O   0", " R1  0"))).warnings;
      expect(generic.map((warning) => warning.code)).toEqual(["import.hydrogen_counts_not_drawn"]);
      expect(generic[0]!.message).toContain("atom 2 (R1) states 2 hydrogens, which a label naming no element cannot carry: only 0 counts");
      expect(generic[0]!.message).not.toContain("derives");
    });

    it("says nothing about a stated count that agrees with the derived one", async () => {
      const { warnings } = await recognize(build({ valence: 2 }));
      expect(warnings).toEqual([]);
    });

    // The proposal draws the radical atom closed-shell, so its stated count is judged against what
    // that drawn atom derives, not against the radical atom the file describes.
    it("names a stated count on a radical atom that differs from what the drawn, radical-free atom derives", async () => {
      const { warnings } = await recognize(build({ valence: 1 }, ["M  RAD  1   2   2"]));
      expect(warnings.map((warning) => warning.code)).toEqual(["import.radicals_not_drawn", "import.hydrogen_counts_not_drawn"]);
      expect(warnings[1]!.message).toContain("atom 2 (O) states 0 hydrogens, ChemDraft derives 1");
    });

    it("says nothing about a stated count on a radical atom that agrees with the drawn, radical-free atom", async () => {
      const { warnings } = await recognize(build({ valence: 2 }, ["M  RAD  1   2   2"]));
      expect(warnings.map((warning) => warning.code)).toEqual(["import.radicals_not_drawn"]);
    });
  });

  describe("warnings from the recognition engine", () => {
    const stereoDropped = {
      code: "ez_dropped_at_abbreviation",
      message: "An E/Z (cis/trans) mark on a double bond next to an abbreviation could not be kept; check the double-bond geometry."
    };
    const atomStereoDropped = {
      code: "atom_stereo_dropped_at_abbreviation",
      message:
        "A stereo mark (wedge, hash or chirality) on or next to an abbreviation could not be kept; check the stereochemistry."
    };

    it("shows a stereo mark dropped at an abbreviation in the review and in the proposed patch, after the agreement warning", async () => {
      const validate = vi.fn(async () => ({
        valid: true,
        errors: [],
        warnings: [{ code: "stereo", message: "Validator note." }]
      }));
      const warned: typeof outcome = {
        ...outcome,
        atoms: [{ index: 0, symbol: "C", x: 0, y: 0, confidence: null }, outcome.atoms[1]!],
        agreement: { runs: 5, agreeing: 4, invalidRuns: 0, scalesPx: [800, 900, 1000, 1100, 1200] },
        warnings: [stereoDropped]
      };

      const prepared = await preparePluginStructureRecognition(warned, image, createPhase4Document(), validate);

      if (prepared.status !== "recognized") throw new Error("expected recognized result");
      const codes = prepared.result.warnings.map((warning) => warning.code);
      expect(codes).toEqual([
        "recognition.scale-disagreement",
        "recognition.stereo_dropped.ez",
        "recognition.missing_confidence",
        "validation.stereo"
      ]);
      expect(prepared.result.warnings[1]).toEqual({ code: "recognition.stereo_dropped.ez", message: stereoDropped.message });
      expect(prepared.result.proposedPatch?.warnings).toEqual(prepared.result.warnings);
      const { hostReview: _hostReview, ...pluginFacing } = prepared;
      expect(PluginRecognitionResultSchema.safeParse(pluginFacing).success).toBe(true);
    });

    it("puts the engine warning first when the readings agreed", async () => {
      const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
      const prepared = await preparePluginStructureRecognition(
        { ...outcome, warnings: [stereoDropped] },
        image,
        createPhase4Document(),
        validate
      );
      if (prepared.status !== "recognized") throw new Error("expected recognized result");
      expect(prepared.result.warnings).toEqual([{ code: "recognition.stereo_dropped.ez", message: stereoDropped.message }]);
      expect(prepared.result.proposedPatch?.warnings).toEqual(prepared.result.warnings);
    });

    // The sidecar expands abbreviations into atoms before it writes the molfile, so the validator no
    // longer sees a '*' atom and its "an abbreviation or superatom may be present" note is gone; the
    // sidecar's abbreviation_expanded warning (map_warnings in molscribe_sidecar.py) says it instead.
    it("shows the abbreviation_expanded warning in the review, the proposed patch and the host's proposal", async () => {
      const expanded = {
        code: "abbreviation_expanded",
        message: "Abbreviations expanded into atoms: MeO, Boc. Check they were read correctly."
      };
      const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
      const prepared = await preparePluginStructureRecognition(
        { ...outcome, warnings: [expanded, atomStereoDropped] },
        image,
        createPhase4Document(),
        validate
      );
      if (prepared.status !== "recognized") throw new Error("expected recognized result");
      const shown = [
        { code: "recognition.abbreviation_expanded", message: expanded.message },
        { code: "recognition.stereo_dropped.atom", message: atomStereoDropped.message }
      ];
      expect(prepared.result.warnings).toEqual(shown);
      expect(prepared.result.proposedPatch?.warnings).toEqual(shown);
      const { hostReview: _hostReview, ...pluginFacing } = prepared;
      expect(PluginRecognitionResultSchema.safeParse(pluginFacing).success).toBe(true);

      const host = new PluginHost({
        now: () => "2026-12-19T00:00:00.000Z",
        createId: () => "fixed",
        requestImage: async () => ({ status: "provided", image: { ...image } }),
        recognizeStructure: async () => prepared
      });
      host.registerPlugin(
        {
          id: "org.test.recognizer",
          name: "Recognizer",
          version: "0.0.1",
          apiVersion: "^0.1.6",
          entry: "dist/plugin.js",
          permissions: ["image.read", "ml.inference", "model.load", "native.execute", "document.proposePatch"],
          contributes: { commands: [{ id: "plugin.recognizer.run", title: "Recognize" }] }
        },
        {
          commandHandlers: {
            "plugin.recognizer.run": async (context: PluginCommandContext) => {
              const acquired = await context.images!.requestImage({ title: "Choose image" });
              if (acquired.status !== "provided") throw new Error("fixture image missing");
              const recognized = await context.recognition!.recognizeStructure(acquired.image);
              if (recognized.status !== "recognized") throw new Error("fixture recognition missing");
              await context.documents.proposePatch(recognized.result.proposedPatch!);
            }
          }
        }
      );
      await host.invokeCommand("plugin.recognizer.run");
      const [queued] = host.listProposedPatches("pending");
      expect(queued!.proposal.warnings).toEqual(shown);
    });

    it("leaves a result without engine warnings exactly as before", async () => {
      const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
      const document = createPhase4Document();
      const without = await preparePluginStructureRecognition(outcome, image, document, validate);
      const empty = await preparePluginStructureRecognition({ ...outcome, warnings: [] }, image, document, validate);
      if (without.status !== "recognized" || empty.status !== "recognized") throw new Error("expected recognized results");
      expect(without.result.warnings).toEqual([]);
      expect(without.result.proposedPatch?.warnings).toEqual([]);
      expect(empty.result.warnings).toEqual(without.result.warnings);
      expect(empty.hostReview).toEqual(without.hostReview);
    });

    it("keeps any other engine code under recognition., drops repeats, and never drops an unreadable entry", () => {
      expect(recognitionEngineWarnings(undefined)).toEqual([]);
      expect(
        recognitionEngineWarnings([
          stereoDropped,
          stereoDropped,
          { code: "ez_dropped_at_abbreviation", message: "Another E/Z message." },
          atomStereoDropped,
          { code: "warnings_truncated", message: "More warnings were omitted." },
          { code: "", message: "No code." },
          { code: "no_message", message: "  " },
          null as unknown as { code: string; message: string }
        ])
      ).toEqual([
        { code: "recognition.stereo_dropped.ez", message: stereoDropped.message },
        { code: "recognition.stereo_dropped.ez", message: "Another E/Z message." },
        { code: "recognition.stereo_dropped.atom", message: atomStereoDropped.message },
        { code: "recognition.warnings_truncated", message: "More warnings were omitted." },
        {
          code: "recognition.unreadable_warning",
          message: "The recognition engine sent a warning that could not be read; check the structure."
        }
      ]);
    });

    // The plugin host keeps one warning per code when it builds the review (mergeRecognitionWarnings in
    // plugin-host), so the two kinds of dropped mark must reach it under different codes.
    it("shows an E/Z mark and an atom stereo mark dropped together, through the real plugin host's review", async () => {
      const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
      const document = createPhase4Document();
      const prepared = await preparePluginStructureRecognition(
        { ...outcome, warnings: [stereoDropped, atomStereoDropped] },
        image,
        document,
        validate
      );
      if (prepared.status !== "recognized") throw new Error("expected recognized result");
      const both = [
        { code: "recognition.stereo_dropped.ez", message: stereoDropped.message },
        { code: "recognition.stereo_dropped.atom", message: atomStereoDropped.message }
      ];
      expect(prepared.result.warnings).toEqual(both);

      const hostImage: PluginProvidedImage = { ...image };
      const host = new PluginHost({
        now: () => "2026-12-19T00:00:00.000Z",
        createId: () => "fixed",
        requestImage: async () => ({ status: "provided", image: hostImage }),
        recognizeStructure: async () => prepared
      });
      host.registerPlugin(
        {
          id: "org.test.recognizer",
          name: "Recognizer",
          version: "0.0.1",
          apiVersion: "^0.1.6",
          entry: "dist/plugin.js",
          permissions: ["image.read", "ml.inference", "model.load", "native.execute", "document.proposePatch"],
          contributes: { commands: [{ id: "plugin.recognizer.run", title: "Recognize" }] }
        },
        {
          commandHandlers: {
            "plugin.recognizer.run": async (context: PluginCommandContext) => {
              const acquired = await context.images!.requestImage({ title: "Choose image" });
              if (acquired.status !== "provided") throw new Error("fixture image missing");
              const recognized = await context.recognition!.recognizeStructure(acquired.image);
              if (recognized.status !== "recognized") throw new Error("fixture recognition missing");
              expect(recognized.result.warnings).toEqual(both);
              await context.documents.proposePatch(recognized.result.proposedPatch!);
            }
          }
        }
      );

      await host.invokeCommand("plugin.recognizer.run");

      const [queued] = host.listProposedPatches("pending");
      expect(queued!.proposal.warnings).toEqual(both);
    });
  });

  // MolScribe writes its molfile before it expands abbreviations, so a label such as CHO stays a '*'
  // atom (written "R", alias CHO). Imported through the shared MOL path that atom is an R placeholder,
  // and the accept's chemistry check refuses it. The sidecar (molscribe_sidecar.py,
  // make_convert_graph_to_smiles) therefore returns a molfile of the expanded molecule whenever it
  // expanded one. Both molfiles below were written by the sidecar through MolScribe's own
  // _convert_graph_to_smiles (pinned commit, RDKit 2026.3.6) from the drawings in
  // packages/fixtures/ocsr/abbreviation_expansion_check.py, both on a 1000 x 640 image: each group's
  // first atom one drawing bond length from the atom its label was bonded to, towards the label.
  describe("a reading with an expanded abbreviation, accepted as the desktop accepts it", { timeout: 30_000 }, () => {
    const v2000 = (atoms: string[], bonds: string[], extra: string[] = []) => [
      "", "     RDKit          2D", "",
      `${String(atoms.length).padStart(3)}${String(bonds.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`,
      ...atoms.map((atom) => `${atom}   0  0  0  0  0  0  0  0  0  0  0  0`), ...bonds, ...extra, "M  END"
    ].join("\n");
    const cinnamaldehydeRing = [
      "    1.5625   -4.0000    0.0000 C", "    2.3438   -3.1000    0.0000 C", "    3.9062   -3.1000    0.0000 C",
      "    4.6875   -4.0000    0.0000 C", "    3.9062   -4.9000    0.0000 C", "    2.3438   -4.9000    0.0000 C",
      "    6.2500   -4.0000    0.0000 C", "    7.5000   -3.1000    0.0000 C"
    ];
    const cinnamaldehydeBonds = [
      "  1  2  2  0", "  1  6  1  0", "  2  3  1  0", "  3  4  2  0", "  4  5  1  0", "  4  7  1  0", "  5  6  2  0", "  7  8  2  0"
    ];
    // The sidecar's molfile: CHO written out, its C a bond length towards the label, every drawn atom unmoved.
    const expandedCinnamaldehyde = v2000(
      [...cinnamaldehydeRing, "    8.8660   -3.1000    0.0000 C", "    9.5491   -4.2830    0.0000 O"],
      [...cinnamaldehydeBonds, "  9 10  2  0", "  8  9  1  0"]
    );
    // What MolScribe itself returns for the same reading: the CHO label is one '*' atom.
    const upstreamCinnamaldehyde = v2000(
      [...cinnamaldehydeRing, "    9.0625   -3.1000    0.0000 R"], [...cinnamaldehydeBonds, "  8  9  1  0"], ["A    9", "CHO"]
    );
    // Methyl (R)-mandelate drawn with CO2Me beside the stereocentre and a hash to OH.
    const expandedMandelate = v2000(
      [
        "    3.1250   -4.0000    0.0000 C", "    3.9062   -3.1000    0.0000 C", "    5.4688   -3.1000    0.0000 C",
        "    6.2500   -4.0000    0.0000 C", "    5.4688   -4.9000    0.0000 C", "    3.9062   -4.9000    0.0000 C",
        "    7.8125   -4.0000    0.0000 C", "    7.8125   -2.0000    0.0000 O", "    9.0792   -4.5404    0.0000 C",
        "   10.1805   -3.7137    0.0000 O", "    9.2445   -5.9076    0.0000 O", "   10.5111   -6.4481    0.0000 C"
      ],
      [
        "  1  2  2  0", "  1  6  1  0", "  2  3  1  0", "  3  4  2  0", "  4  5  1  0", "  4  7  1  0", "  5  6  2  0",
        "  7  8  1  6", "  9 10  2  0", "  9 11  1  0", " 11 12  1  0", "  7  9  1  0"
      ]
    );

    /** Recognize `reading` through the real plugin host, then accept the proposal as MainWindow's
     * acceptPluginProposal does: the host's accept application, normalization and the RDKit-backed
     * chemistry check every insertion passes before it commits. */
    async function recognizeAndAccept(reading: typeof outcome) {
      const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));
      const before = createPhase4Document();
      const prepared = await preparePluginStructureRecognition(reading, image, before, validate);
      if (prepared.status !== "recognized") throw new Error(`expected a recognized result: ${JSON.stringify(prepared)}`);
      const proposed = (prepared.result.proposedPatch!.patch as unknown as { object: MoleculeObject }).object;
      const host = new PluginHost({
        now: () => "2026-12-19T00:00:00.000Z",
        getActiveDocument: () => before,
        getSelection: () => ({ objectIds: [], molecules: [] }),
        requestImage: async () => ({ status: "provided", image: { ...image } }),
        recognizeStructure: async () => prepared
      });
      host.registerPlugin(
        {
          id: "org.test.recognizer", name: "Recognizer", version: "0.0.1", apiVersion: "^0.1.6", entry: "dist/plugin.js",
          permissions: ["image.read", "ml.inference", "model.load", "native.execute", "document.proposePatch"],
          contributes: { commands: [{ id: "plugin.recognizer.run", title: "Recognize" }] }
        },
        {
          commandHandlers: {
            "plugin.recognizer.run": async (context: PluginCommandContext) => {
              const acquired = await context.images!.requestImage({ title: "Choose image" });
              if (acquired.status !== "provided") throw new Error("fixture image missing");
              const recognized = await context.recognition!.recognizeStructure(acquired.image);
              if (recognized.status !== "recognized") throw new Error("fixture recognition missing");
              await context.documents.proposePatch(recognized.result.proposedPatch!);
            }
          }
        }
      );
      await host.invokeCommand("plugin.recognizer.run");
      const [queued] = host.listProposedPatches("pending");
      if (!queued) throw new Error("the proposal was not queued");
      try {
        let accepted = normalizeCommittedDocument(previewAcceptedPluginProposal(host, queued.id, before));
        const refreshed = refreshPluginPatchChemistry(before, accepted, rebasePluginPatch(before, queued.proposal, true));
        if (refreshed) accepted = await refreshed;
        const committed: ChemDraftDocument = host.acceptProposedPatch(queued.id, before, { apply: () => accepted });
        const molecule = committed.pages.flatMap((page) => page.objects).find((object) => object.id === proposed.id);
        if (molecule?.type !== "molecule") throw new Error("the recognized molecule was not committed");
        return { proposed, committed: molecule, refusal: undefined };
      } catch (error) {
        return { proposed, committed: undefined, refusal: error as Error };
      }
    }

    it.each([
      ["(E)-cinnamaldehyde, CHO expanded: E kept", "O=C/C=C/c1ccccc1", expandedCinnamaldehyde, "C9H8O"],
      ["methyl (R)-mandelate, CO2Me expanded: the hashed stereocentre kept", "COC(=O)[C@@H](O)c1ccccc1", expandedMandelate, "C9H10O3"]
    ])("%s: inserts with no refusal, and its chemistry is the reading's SMILES", async (_name, smiles, molfile, formula) => {
      const { proposed, committed, refusal } = await recognizeAndAccept({ ...outcome, smiles, molfile });

      expect(refusal).toBeUndefined();
      expect(proposed.atoms.map((atom) => atom.element).filter((element) => element !== "C" && element !== "O")).toEqual([]);
      expect(committed!.structure).toBe(molfile);
      expect(committed!.chemistry?.formula).toBe(formula);
      const context = desktopWriteInspectionContext();
      const drawn = await inspectMolecule(context, committed!);
      const read = await inspectSmiles(context, smiles);
      expect(drawn.canonicalSmiles).toBe(read.canonicalSmiles);
      expect(drawn.canonicalSmiles).toMatch(smiles.includes("@") ? /@/ : /\//);
    });

    it("MolScribe's own molfile, with the CHO label still a '*' atom, is the refusal seen in the app", async () => {
      const { proposed, committed, refusal } = await recognizeAndAccept({
        ...outcome, smiles: "O=C/C=C/c1ccccc1", molfile: upstreamCinnamaldehyde
      });

      // The preview draws the label as an R placeholder, not as CHO's atoms.
      expect(proposed.atoms.some((atom) => atom.element === "R" || atom.element === "R1")).toBe(true);
      expect(committed).toBeUndefined();
      expect(refusal?.message ?? "").toMatch(/^Plugin write refused: cannot refresh stored chemistry for molecule "[^"]+"\./);
      expect(refusal?.message ?? "").toContain('Atom label "R" is not an element symbol');
    });
  });

  it("reports invalid chemistry and never constructs a proposal", async () => {
    const validate = vi.fn(async () => ({
      valid: false,
      errors: [{ code: "sanitize", message: "The recognized molfile could not be sanitized." }],
      warnings: []
    }));

    const prepared = await preparePluginStructureRecognition(outcome, image, createPhase4Document(), validate);

    expect(prepared).toEqual({
      status: "failed",
      code: "invalidResult",
      message: "The recognized molfile could not be sanitized."
    });
  });
});
