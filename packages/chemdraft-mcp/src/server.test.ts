import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  truncate,
  utimes,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyDocument, moleculeToMolfileV3000, serializeDocument, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
// The parser belongs to cdx-compat, not the desktop app; this path follows per-package module folders.
import { XMLParser } from "../../cdx-compat/node_modules/fast-xml-parser";
import { cdxElementFromOrderedTree, type CdxElement } from "../../cdx-compat/src/cdxBinary";
import { electronMarkDrawing, isolatedMethylRadicalDrawing, storedMarkView } from "../../document-workflow-core/test/electronMarkContractFixtures";
import { compositionFromRdkitJson, type RdkitJson } from "../../rdkit-adapter/src/composition";
import { ensureRdkit, resetRdkitForTesting } from "../../rdkit-adapter/src/conformer";
import { resetIsoSpecForTesting } from "../../isospec-adapter/src/index";
import type { CliIo } from "../../chemdraft-cli/src/output";
import { exportDocumentToCdxml, openChemDraftPayload } from "@chemdraft/cdx-compat";
import { committedElectronMarkAssignments, nativeElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import { runRenderDocumentCommand } from "../../chemdraft-cli/src/commands/renderDocument";
import { canonicalSmiles } from "../../chemdraft-cli/src/document";
import { loadAgentDocument } from "../../chemdraft-cli/src/documentInput";
import { NMR_PLUGIN_DIR_ENV, NMR_PLUGIN_ID, runNmrCommand } from "../../chemdraft-cli/src/commands/nmr";
import { CDXML_STYLE_REFERENCE_ENV, MAX_STYLE_REFERENCE_BYTES } from "../../chemdraft-cli/src/styleReference";
import { molfileCoordinateScale, nativeBondOrderResolution } from "@chemdraft/layout-engine";
import { parseMolfileGraph } from "@chemdraft/clipboard-adapter";
import { metalHydrogenLossCases, preservedRadicalExportCases, radicalExportCases, readAtomStates } from "../../document-workflow-core/test/radicalExportFixtures";
import { chargeSeparationCases } from "../../document-workflow-core/test/chargeSeparationFixtures";
import {
  electronMarkSurfaceAtomFields,
  electronMarkSurfaceAtomFieldsOf,
  electronMarkSurfaceCommittedOwners,
  electronMarkSurfaceDocument,
  electronMarkSurfacePageIds,
  electronMarkSurfaceRawOwners,
  electronMarkSurfaceSmiles
} from "../../document-workflow-core/test/electronMarkSurfaceFixture";

import {
  createChemDraftMcpServer,
  type ChemDraftMcpDependencies,
  type CliCommand
} from "./server";

// A pass-through spy on the real exporter: the CLI's import of it resolves to this one module
// (vitest.config.ts), so the owner cases can see the options it receives, and every other case of
// this file still gets the real function's result.
vi.mock("@chemdraft/cdx-compat", async importOriginal => {
  const actual = await importOriginal<typeof import("@chemdraft/cdx-compat")>();
  return { ...actual, exportDocumentToCdxml: vi.fn(actual.exportDocumentToCdxml) };
});

const connections: Array<{ client: Client; server: ReturnType<typeof createChemDraftMcpServer> }> = [];

const temporaryDirectories: string[] = [];

async function connect(dependencies: ChemDraftMcpDependencies = {}) {
  const server = createChemDraftMcpServer(dependencies);
  const client = new Client({ name: "chemdraft-mcp-test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  connections.push({ client, server });
  return client;
}

function imageBytes(content: unknown): Buffer {
  if (!Array.isArray(content)) throw new Error("Expected MCP content blocks.");
  const image = content.find((block): block is { type: "image"; data: string } =>
    typeof block === "object" && block !== null &&
    (block as { type?: unknown }).type === "image" &&
    typeof (block as { data?: unknown }).data === "string"
  );
  if (!image) throw new Error("Expected an MCP image block.");
  return Buffer.from(image.data, "base64");
}

function textBlocks(content: unknown): string[] {
  if (!Array.isArray(content)) throw new Error("Expected MCP content blocks.");
  return content.flatMap((block) =>
    typeof block === "object" && block !== null &&
    (block as { type?: unknown }).type === "text" &&
    typeof (block as { text?: unknown }).text === "string"
      ? [(block as { text: string }).text]
      : []
  );
}

function jsonPayload(content: unknown): Record<string, unknown> {
  if (!Array.isArray(content)) throw new Error("Expected MCP content blocks.");
  const text = content.find((block): block is { type: "text"; text: string } =>
    typeof block === "object" && block !== null &&
    (block as { type?: unknown }).type === "text" &&
    typeof (block as { text?: unknown }).text === "string"
  );
  if (!text) throw new Error("Expected an MCP JSON text block.");
  return JSON.parse(text.text) as Record<string, unknown>;
}

afterAll(() => {
  resetRdkitForTesting();
  resetIsoSpecForTesting();
});

afterEach(async () => {
  await Promise.all(connections.splice(0).flatMap(({ client, server }) => [client.close(), server.close()]));
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("ChemDraft MCP server", () => {
  it("CLI and MCP native renders preserve stored electron marks and literal links", async () => {
    const directory = await mkdtemp(join(tmpdir(), "chemdraft-marks-"));
    temporaryDirectories.push(directory);
    const client = await connect();
    const descendants = (node: CdxElement): CdxElement[] => [node, ...node.kids.flatMap(descendants)];
    const boundingBoxes = new Map<number, string>();
    for (const angle of [0, 37, 90, 180] as const) {
      for (const target of ["oxygen", "b0", "b1", "point"] as const) {
        for (const radical of angle === 0 && target === "oxygen" ? [false, true] : [false]) {
          const input: ChemDraftDocument = electronMarkDrawing(angle);
          const freshPair = electronMarkDrawing(angle).pages[0]!.objects.find((object): object is ElectronMarkObject =>
            object.type === "electron-mark" && object.id === "lp");
          if (!freshPair) throw new Error("Missing fresh lone pair");
          const expectedAnchor: ElectronMarkObject["anchor"] = target === "point"
            ? { kind: "point", point: { x: freshPair.x + freshPair.width / 2, y: freshPair.y + freshPair.height / 2 } }
            : { kind: "atom", objectId: target === "oxygen" ? "A" : "B", atomId: target === "oxygen" ? "o" : target };
          const pair = input.pages[0]!.objects.find((object): object is ElectronMarkObject =>
            object.type === "electron-mark" && object.id === "lp");
          if (!pair) throw new Error("Missing lone pair");
          if (target === "b0" || target === "b1") pair.anchor = { kind: "atom", objectId: "B", atomId: target };
          if (target === "point") pair.anchor = { kind: "point", point: { x: pair.x + pair.width / 2, y: pair.y + pair.height / 2 } };
          if (radical) {
            const extra: ChemDraftDocument = isolatedMethylRadicalDrawing();
            const carbon = extra.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule");
            const dot = extra.pages[0]!.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark");
            if (!carbon || !dot) throw new Error("Missing radical control");
            carbon.id = "R"; carbon.x = 700; carbon.y = 700;
            carbon.atoms[0]!.id = "r0"; carbon.atoms[0]!.x = 700; carbon.atoms[0]!.y = 700;
            dot.x = 710; dot.y = 696;
            dot.anchor = { kind: "atom", objectId: "R", atomId: "r0" };
            input.pages[0]!.objects.push(carbon, dot);
          }
          const snapshot: ChemDraftDocument = structuredClone(input);
          const source = serializeDocument(input);
          const inputPath = join(directory, "source.json");
          await writeFile(inputPath, source, "utf8");
          const lines: string[] = [], errors: string[] = [];
          const io: CliIo = { stdout: line => lines.push(line), stderr: line => errors.push(line) };
          const exit = await runRenderDocumentCommand(["--document", inputPath, "--out", join(directory, "cli.chemdraft"), "--format", "chemdraft"], io);
          expect(exit, errors.join("\n")).toBe(0);
          expect(lines).toHaveLength(1);
          const cliPayload: Record<string, unknown> = JSON.parse(lines[0]!);
          const outputPath = (payload: Record<string, unknown>): string => {
            expect(payload).toMatchObject({ ok: true, format: "chemdraft" });
            const expectedRows = [
              { objectId: "A", canonicalSmiles: "C[O-]", stereoCenters: 0 },
              { objectId: "B", canonicalSmiles: "CC", stereoCenters: 0 },
              ...(radical ? [{ objectId: "R", canonicalSmiles: "[CH3]", stereoCenters: 0 }] : [])
            ];
            if (!Array.isArray(payload.molecules)) throw new Error("Expected molecule results");
            expect(payload.molecules.map((row: { objectId: string }) => row.objectId).sort()).toStrictEqual(expectedRows.map(row => row.objectId).sort());
            for (const row of expectedRows) {
              expect(payload.molecules.find((candidate: { objectId: string }) => candidate.objectId === row.objectId)).toMatchObject(row);
            }
            if (!Array.isArray(payload.files) || payload.files.length !== 1 || typeof payload.files[0] !== "string") throw new Error("Expected one output path");
            expect(extname(payload.files[0])).toBe(".chemdraft");
            return payload.files[0];
          };
          const checkFile = async (path: string) => {
            const xml = await readFile(path, "utf8");
            const decoded = openChemDraftPayload(xml).document;
            if (!decoded) throw new Error("Missing native document");
            expect(storedMarkView(decoded)).toStrictEqual(storedMarkView(snapshot));
            const marks = decoded.pages[0]!.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
            expect(marks.map(mark => mark.id)).toStrictEqual(radical ? ["m", "lp", "free", "dot"] : ["m", "lp", "free"]);
            expect(marks[0]!.anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
            expect(marks[1]!.anchor).toStrictEqual(expectedAnchor);
            expect(marks[2]!.anchor).toStrictEqual({ kind: "point", point: { x: 540, y: 430 } });
            if (radical) expect(marks[3]!.anchor).toStrictEqual({ kind: "atom", objectId: "R", atomId: "r0" });
            const root: CdxElement = cdxElementFromOrderedTree(new XMLParser({ preserveOrder: true,
              ignoreAttributes: false, attributeNamePrefix: "", trimValues: false }).parse(xml));
            const pages = descendants(root).filter(node => node.name === "page");
            expect(pages).toHaveLength(1);
            const fragments = descendants(pages[0]!).filter(node => node.name === "fragment");
            const oxygenFragment = fragments.find(fragment => fragment.kids.some(node => node.name === "n" && node.attrs.Element === "8"));
            if (!oxygenFragment) throw new Error("Missing oxygen fragment");
            const oxygen = oxygenFragment.kids.find(node => node.name === "n" && node.attrs.Element === "8");
            if (!oxygen) throw new Error("Missing oxygen node");
            const ethane = fragments.find(fragment => fragment !== oxygenFragment && fragment.kids.filter(node => node.name === "n").length === 2);
            if (!ethane) throw new Error("Missing ethane fragment");
            const nodes = ethane.kids.filter(node => node.name === "n");
            expect(nodes).toHaveLength(2);
            expect(nodes[0]!.attrs.Element).toBeUndefined();
            expect(nodes[1]!.attrs.Element).toBeUndefined();
            expect(nodes[0]!.attrs.id).toBeTruthy();
            expect(nodes[1]!.attrs.id).toBeTruthy();
            expect(nodes[0]!.attrs.id).not.toBe(nodes[1]!.attrs.id);
            const bonds = ethane.kids.filter(node => node.name === "b");
            expect(bonds).toHaveLength(1);
            expect(bonds[0]!.attrs).toMatchObject({ B: nodes[0]!.attrs.id, E: nodes[1]!.attrs.id, Order: "1" });
            const graphics = descendants(pages[0]!).filter(node => node.name === "graphic" && node.attrs.GraphicType === "Symbol" && node.attrs.SymbolType === "LonePair");
            expect(graphics).toHaveLength(1);
            const boundingBox = graphics[0]!.attrs.BoundingBox;
            expect(typeof boundingBox).toBe("string");
            if (typeof boundingBox !== "string") throw new Error("Missing lone pair bounding box");
            if (!boundingBoxes.has(angle)) boundingBoxes.set(angle, boundingBox);
            expect(boundingBox).toBe(boundingBoxes.get(angle));
            const links = graphics[0]!.kids.filter(node => node.name === "represent");
            if (target === "point") expect(links).toHaveLength(0);
            else {
              expect(links).toHaveLength(1);
              const id = target === "oxygen" ? oxygen.attrs.id : nodes[target === "b0" ? 0 : 1]!.attrs.id;
              expect(id).toBeTruthy();
              expect(links[0]!.attrs).toMatchObject({ attribute: "Radical", object: id });
            }
            const molecules = decoded.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
            expect(molecules).toHaveLength(radical ? 3 : 2);
            expect(decoded.pages.map(page => page.id)).toStrictEqual(["p"]);
            expect(molecules.map(molecule => molecule.id)).toStrictEqual(radical ? ["A", "B", "R"] : ["A", "B"]);
            expect(molecules[0]!.atoms.map(({ id, element, formalCharge, markCharge, markRadicals }) =>
              ({ id, element, formalCharge, markCharge, markRadicals }))).toStrictEqual([
              { id: "c", element: "C", formalCharge: 0, markCharge: undefined, markRadicals: undefined },
              { id: "o", element: "O", formalCharge: -1, markCharge: -1, markRadicals: undefined }
            ]);
            expect(molecules[1]!.atoms.map(({ id, element, formalCharge, markCharge, markRadicals }) =>
              ({ id, element, formalCharge, markCharge, markRadicals }))).toStrictEqual([
              { id: "b0", element: "C", formalCharge: 0, markCharge: undefined, markRadicals: undefined },
              { id: "b1", element: "C", formalCharge: 0, markCharge: undefined, markRadicals: undefined }
            ]);
            expect(molecules[0]!.bonds).toStrictEqual([{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }]);
            expect(molecules[1]!.bonds).toStrictEqual([{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }]);
            if (radical) {
              expect(molecules[2]!.atoms[0]).toMatchObject({ id: "r0", element: "C", formalCharge: 0, markRadicals: 1 });
              expect(molecules[2]!.bonds).toStrictEqual([]);
            }
            const rdkit = await ensureRdkit();
            const expected = [
              { id: "A", smiles: "C[O-]", formula: "CH3O", charge: -1, radicals: 0, atoms: 2, bonds: 1 },
              { id: "B", smiles: "CC", formula: "C2H6", charge: 0, radicals: 0, atoms: 2, bonds: 1 },
              ...(radical ? [{ id: "R", smiles: "[CH3]", formula: "CH3", charge: 0, radicals: 1, atoms: 1, bonds: 0 }] : [])
            ];
            for (const item of expected) {
              const molecule = molecules.find(candidate => candidate.id === item.id);
              if (!molecule) throw new Error(`Missing molecule ${item.id}`);
              const molfile = moleculeToMolfileV3000(molecule, { fromDocFrame: true,
                kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders }).contents;
              const parsed = rdkit.get_mol(molfile);
              if (!parsed) throw new Error(`RDKit could not read ${item.id}`);
              try {
                const composition = compositionFromRdkitJson(JSON.parse(parsed.get_json!()) as RdkitJson);
                expect(composition.elements).toStrictEqual(item.id === "A"
                  ? [{ symbol: "C", count: 1 }, { symbol: "H", count: 3 }, { symbol: "O", count: 1 }]
                  : [{ symbol: "C", count: item.id === "B" ? 2 : 1 }, { symbol: "H", count: item.id === "B" ? 6 : 3 }]);
                expect(parsed.get_smiles!()).toBe(item.smiles);
                expect(composition).toMatchObject({ formula: item.formula, formalCharge: item.charge,
                  radicalElectronCount: item.radicals, atomCount: item.atoms, bondCount: item.bonds });
                const stereo = JSON.parse((parsed as typeof parsed & { get_stereo_tags(): string }).get_stereo_tags()) as { CIP_atoms?: unknown[]; CIP_bonds?: unknown[] };
                expect(stereo.CIP_atoms ?? []).toHaveLength(0);
                expect(stereo.CIP_bonds ?? []).toHaveLength(0);
              } finally { parsed.delete(); }
            }
            return xml;
          };
          const cliPath = outputPath(cliPayload);
          const cliXml = await checkFile(cliPath);
          for (const args of [{ documentJson: source }, { documentPath: cliPath }]) {
            const callDirectory = await mkdtemp(join(tmpdir(), "chemdraft-marks-mcp-"));
            temporaryDirectories.push(callDirectory);
            const result = await client.callTool({ name: "render_document", arguments: { ...args, format: "chemdraft", outDir: callDirectory } });
            expect(result.isError, JSON.stringify(result)).not.toBe(true);
            const payload = jsonPayload(result.content);
            if ("documentPath" in args) expect(payload.document).toBe(cliPath);
            const reported = outputPath(payload);
            const withinCall = relative(callDirectory, reported);
            expect(withinCall).not.toBe("");
            expect(withinCall.startsWith("..")).toBe(false);
            expect(isAbsolute(withinCall)).toBe(false);
            expect(reported).not.toBe(cliPath);
            await checkFile(reported);
          }
          expect(await readFile(cliPath, "utf8")).toBe(cliXml);
          expect(await readFile(inputPath, "utf8")).toBe(source);
          expect(input).toStrictEqual(snapshot);
        }
      }
    }
    expect(boundingBoxes.size).toBe(4);
    expect(new Set(boundingBoxes.values()).size).toBe(4);
  }, 120_000);
  it("reads a bundled model for predict_nmr only while the plugin directory is trusted", async () => {
    const root = await mkdtemp(join(tmpdir(), "chemdraft-mcp-nmr-trust-"));
    temporaryDirectories.push(root);
    const trustConfigPath = join(root, "trusted-plugins.json");
    const pluginDir = fileURLToPath(new URL("../../chemdraft-cli/src/commands/__fixtures__/nmr-plugin", import.meta.url));
    await writeFile(trustConfigPath, JSON.stringify({
      version: 1, trustedPlugins: [{ id: NMR_PLUGIN_ID, dir: pluginDir }]
    }));

    vi.stubEnv(NMR_PLUGIN_DIR_ENV, pluginDir);
    try {
      const client = await connect({ commands: { nmr: (argv, io) => runNmrCommand(argv, io, { trustConfigPath }) } });
      const request = { name: "predict_nmr", arguments: { smiles: "CCO", nuclei: ["1H"] } };
      const accepted = await client.callTool(request);
      expect(accepted.isError).not.toBe(true);
      expect(jsonPayload(accepted.content).warnings).toContain("NMR_FIXTURE_MODEL: bundled test model bytes");

      await writeFile(trustConfigPath, JSON.stringify({ version: 1, trustedPlugins: [] }));
      const refused = await client.callTool(request);
      expect(refused.isError).toBe(true);
      expect(textBlocks(refused.content).join("\n")).toContain("that directory is not listed in the plugin trust file");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("native compatibility: keeps named read warnings and minimum in a rendering failure JSON result", async () => {
    const client = await connect({ commands: { renderDocument: async (argv, io) => {
      // Reading succeeds, but a directory at the output destination makes writing fail.
      await mkdir(argv[argv.indexOf("--out") + 1]!);
      return runRenderDocumentCommand(argv, io);
    } } });
    const result = await client.callTool({ name: "render_document", arguments: {
      documentJson: JSON.stringify({ ...createEmptyDocument(), minAppVersion: "1.10.2", conditionsLabel: "keep" }),
      format: "chemdraft"
    } });
    expect(result.isError).toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({ ok: false, minAppVersion: "1.10.2",
      documentWarnings: [expect.objectContaining({ code: "NATIVE_UNKNOWN_FIELD_PRESERVED", path: ["conditionsLabel"] })],
      error: expect.any(String) });
  });
  it.each(["inline", "path"])("native compatibility: %s input reports warnings/minimum and preserves future content", async source => {
    const directory = await mkdtemp(join(tmpdir(), "chemdraft-mcp-forward-")); temporaryDirectories.push(directory);
    const documentJson = JSON.stringify({ ...createEmptyDocument(), formatVersion: "1.10.0", minAppVersion: "1.10.2",
      conditionsLabel: { text: "keep this" }, styles: { drawing: { stylePresetId: "future-preset" } } });
    const documentPath = join(directory, "future.json");
    await writeFile(documentPath, documentJson);
    const client = await connect();
    const result = await client.callTool({ name: "render_document", arguments: {
      ...(source === "inline" ? { documentJson } : { documentPath }), format: "chemdraft", outDir: directory
    } });
    expect(result.isError).not.toBe(true);
    const payload = jsonPayload(result.content);
    expect(payload).toMatchObject({ ok: true, minAppVersion: "1.10.2",
      documentWarnings: [expect.any(Object), expect.any(Object)] });
    expect(payload.documentWarnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "NATIVE_UNKNOWN_FIELD_PRESERVED", path: ["conditionsLabel"], originalValue: { text: "keep this" } }),
      expect.objectContaining({ code: "NATIVE_STYLE_PRESET_FALLBACK", originalValue: "future-preset" })
    ]));
    const saved = openChemDraftPayload(await readFile((payload.files as string[])[0]!, "utf8"));
    const raw = JSON.parse(serializeDocument(saved.document!));
    expect(raw.conditionsLabel).toEqual({ text: "keep this" });
    expect(raw.styles.drawing.stylePresetId).toBe("future-preset");
    expect(raw.minAppVersion).toBe("1.10.2");
  });
  it("checks built-in templates before OPSIN for name_to_structure", async () => {
    const client = await connect();
    const tools = await client.listTools();
    expect(tools.tools.find(tool => tool.name === "name_to_structure")?.description).toContain("templates before OPSIN");
    const result = await client.callTool({ name: "name_to_structure", arguments: { name: "β-CD" } });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({ ok: true, source: "template", templateId: "beta-cyclodextrin" });
    const rendered = await client.callTool({ name: "render_structure", arguments: {
      smiles: jsonPayload(result.content).smiles, format: "svg"
    } });
    expect(rendered.isError, JSON.stringify(rendered)).not.toBe(true);
    expect(jsonPayload(rendered.content)).toMatchObject({ ok: true, layout: "template:beta-cyclodextrin" });
  }, 60_000);
  it("rejects DPI on every tool format that produces no PNG", async () => {
    const client = await connect();
    const cases = [
      { name: "build_document", args: { smiles: "CC" } },
      { name: "render_structure", args: { smiles: "CC", format: "svg" } },
      { name: "render_grid", args: { items: [{ name: "a", smiles: "CC" }], format: "svg" } },
      { name: "render_reaction", args: { reactants: ["CC"], products: ["CC"], format: "svg" } },
      ...["svg", "pdf", "chemdraft"].map((format) => ({ name: "render_document",
        args: { documentJson: serializeDocument(createEmptyDocument()), format } }))
    ];
    for (const { name, args } of cases) {
      const error = await client.callTool({ name, arguments: { ...args, style: "document", dpi: 300 } });
      expect(error.isError, name).toBe(true);
      expect(textBlocks(error.content).join("\n"), name).toMatch(/--dpi requires PNG output/);
    }
  });
  it("renders document style at its natural point size and surfaces conflicts", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "render_structure", arguments: {
      smiles: "CCO", style: "document", format: "svg"
    } });
    expect(result.isError).not.toBe(true);
    const svg = textBlocks(result.content).find((text) => text.startsWith("<svg"))!;
    expect(svg).toMatch(/width="[\d.]+pt" height="[\d.]+pt"/);
    expect(jsonPayload(result.content)).toMatchObject({ style: "document", widthPt: expect.any(Number), heightPt: expect.any(Number) });
    for (const args of [{ style: "document", width: 600 }, { style: "document", bondLength: 22 },
      { style: "document", padding: 4 }, { dpi: 300 }, { style: "document", dpi: 1201 }]) {
      const error = await client.callTool({ name: "render_structure", arguments: { smiles: "CC", ...args } });
      expect(error.isError).toBe(true);
      expect(textBlocks(error.content).join("\n")).toMatch(/--style|--dpi/);
    }
    // This is the first real render and pays cold engine/module-worker loading. Match the
    // existing real-render budget below; the worker still enforces its own layout deadline.
  }, 60_000);
  it.each(chargeSeparationCases)("renders neutral-drawn $name with an info note", async ({ molecule, smiles }) => {
    const document = createEmptyDocument();
    document.pages[0]!.objects = [molecule];
    const client = await connect();
    const result = await client.callTool({ name: "render_document", arguments: {
      documentJson: serializeDocument(document), format: "svg"
    } });
    expect(result.isError).not.toBe(true);
    const payload = jsonPayload(result.content) as {
      exportWarnings: { code: string; severity: string; message: string }[];
      warnings: string[]; molecules: { canonicalSmiles: string }[];
    };
    expect(payload.molecules[0]!.canonicalSmiles).toBe(smiles);
    expect(payload.exportWarnings).toEqual([expect.objectContaining({
      code: "export.smiles_charge_separated", severity: "info"
    })]);
    expect(payload.warnings).toEqual([payload.exportWarnings[0]!.message]);
  });
  it.each([...radicalExportCases, ...metalHydrogenLossCases.map((entry) => ({ ...entry, loss: true })), ...preservedRadicalExportCases.map((entry) => ({ ...entry, loss: false }))])("preserves or refuses native radical input: $name", async ({ molecule, states, loss }) => {
    const document = createEmptyDocument();
    document.pages[0]!.objects = [molecule];
    const client = await connect();
    const result = await client.callTool({ name: "render_document", arguments: {
      documentJson: serializeDocument(document), format: "svg"
    } });
    if (!loss && molecule.atoms.every((atom) => (atom.markRadicals ?? 0) <= 2)) {
      expect(result.isError).not.toBe(true);
      const payload = jsonPayload(result.content) as { warnings: string[]; molecules: { canonicalSmiles: string }[] };
      expect(payload.warnings).toEqual([]);
      expect(await readAtomStates(payload.molecules[0]!.canonicalSmiles, true)).toEqual(states);
    } else {
      expect(result.isError).toBe(true);
      expect(textBlocks(result.content).join("\n")).toContain(`Atom ${molecule.atoms[0]!.id}`);
      expect(textBlocks(result.content).join("\n")).toMatch(/(?:radical electrons?|total hydrogens?)/);
      if (loss) expect(textBlocks(result.content).join("\n")).toContain("SMILES reparses with");
    }
  });

  it("lists all ten ChemDraft CLI tools", async () => {
    const client = await connect();
    const result = await client.listTools();
    expect(result.tools.map((tool) => tool.name).sort()).toEqual([
      "analyze_structure",
      "build_document",
      "check_stereo",
      "export_structure",
      "name_to_structure",
      "predict_nmr",
      "render_document",
      "render_grid",
      "render_reaction",
      "render_structure"
    ]);
    const reaction = result.tools.find((tool) => tool.name === "render_reaction")!;
    expect(reaction.inputSchema).toMatchObject({
      properties: {
        reactionSmiles: expect.any(Object),
        reactants: expect.any(Object),
        agents: expect.any(Object),
        products: expect.any(Object),
        above: expect.objectContaining({ maxItems: 6, items: expect.objectContaining({ maxLength: 2000 }) }),
        below: expect.objectContaining({ maxItems: 6, items: expect.objectContaining({ maxLength: 2000 }) }),
        caption: expect.objectContaining({ minLength: 1, maxLength: 300 }),
        conditions: expect.objectContaining({ maxLength: 2000 }),
        format: expect.any(Object),
        background: expect.any(Object)
      }
    });
    expect(result.tools.find((tool) => tool.name === "render_structure")!.inputSchema).toMatchObject({
      properties: {
        padding: expect.any(Object),
        bondLength: expect.any(Object)
      }
    });
    expect(result.tools.find((tool) => tool.name === "render_grid")!.inputSchema).toMatchObject({
      properties: {
        format: expect.any(Object),
        padding: expect.any(Object),
        gutter: expect.any(Object),
        background: expect.any(Object)
      }
    });
    expect(result.tools.find((tool) => tool.name === "predict_nmr")!.inputSchema).toMatchObject({
      properties: {
        statistic: expect.any(Object),
        ignoreLabileHydrogens: expect.any(Object)
      }
    });
    expect(result.tools.find((tool) => tool.name === "name_to_structure")!.inputSchema).toMatchObject({
      properties: { allowAmbiguous: expect.any(Object) }
    });
    expect(result.tools.find((tool) => tool.name === "analyze_structure")!.description)
      .toContain("not-requested");
    expect(result.tools.find((tool) => tool.name === "check_stereo")!.description)
      .toContain("E/Z");
    const radicalRule = "Radicals with one or two unpaired electrons on an atom are drawn with editable radical dots and exported only when their identity is verified; any other radical is refused rather than silently changed.";
    const description = (name: string) => result.tools.find((tool) => tool.name === name)!.description!;
    for (const name of ["build_document", "render_structure", "render_grid", "render_reaction", "name_to_structure", "export_structure"]) {
      expect(description(name), name).toContain(radicalRule);
    }
    expect(description("check_stereo")).toContain("Radicals are refused rather than silently changed");
    expect(description("render_reaction")).toContain(
      "Agent labels are formulas; a radical agent is refused, so give a radical as a reactant or product or name it in the conditions."
    );
    expect(description("render_reaction")).not.toContain("SMILES fallback");
  });

  describe("radicals", () => {
    const TEMPO = "CC1(C)CCCC(C)(C)N1[O]";
    const freshOutDir = async () => {
      const outDir = await mkdtemp(join(tmpdir(), "chemdraft-mcp-radical-"));
      temporaryDirectories.push(outDir);
      return outDir;
    };
    const listing = async (outDir: string) => (await readdir(outDir, { recursive: true })).map(String);

    it("refuses a radical reaction agent with one text block that says what to do, and draws nothing", async () => {
      const client = await connect();
      const outDir = await freshOutDir();
      const result = await client.callTool({ name: "render_reaction",
        arguments: { reactants: ["CCO"], agents: [TEMPO], products: ["CC=O"], outDir } });
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(1);
      expect(textBlocks(result.content)).toEqual([
        `Reaction agent "${TEMPO}" is a radical. ChemDraft cannot yet show a radical above the reaction arrow; give it as a reactant or product, or name it in the conditions text.`
      ]);
      expect((await listing(outDir)).filter((file) => /\.(?:png|svg)$/.test(file))).toEqual([]);
    });

    it("builds TEMPO as a native document with one dot anchored to its oxygen", async () => {
      const client = await connect();
      const result = await client.callTool({ name: "build_document", arguments: { smiles: TEMPO } });
      expect(result.isError).not.toBe(true);
      const page = openChemDraftPayload(textBlocks(result.content)[1]!).document!.pages[0]!;
      const molecule = page.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
      const oxygen = molecule.atoms.find((atom) => atom.element === "O")!;
      expect(oxygen.markRadicals).toBe(1);
      const marks = page.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
      expect(marks).toHaveLength(1);
      expect(marks[0]!.anchor).toEqual({ kind: "atom", objectId: molecule.id, atomId: oxygen.id });
    });

    it("renders TEMPO's radical dot in SVG", async () => {
      const client = await connect();
      const result = await client.callTool({ name: "render_structure", arguments: { smiles: TEMPO, format: "svg" } });
      expect(result.isError).not.toBe(true);
      expect(textBlocks(result.content)[1]).toContain('data-mark-kind="radical-dot"');
    });

    it("exports TEMPO to SDF with its identity", async () => {
      const client = await connect();
      const result = await client.callTool({ name: "export_structure", arguments: { smiles: TEMPO, format: "sdf" } });
      expect(result.isError).not.toBe(true);
      const sdf = textBlocks(result.content)[1]!;
      expect(await canonicalSmiles(sdf.split("> <")[0]!, "export")).toBe(await canonicalSmiles(TEMPO, "input"));
    });

    it("refuses [C] in build_document with one text block naming it, and writes no file", async () => {
      const client = await connect();
      const outDir = await freshOutDir();
      const result = await client.callTool({ name: "build_document", arguments: { smiles: "[C]", outDir } });
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(1);
      expect(textBlocks(result.content)).toEqual([
        'Unable to build a document from SMILES "[C]": Atom 1 carries 4 radical electrons; ChemDraft can draw at most two unpaired electrons on one atom.'
      ]);
      expect((await listing(outDir)).filter((file) => file.endsWith(".json"))).toEqual([]);
    });
  });

  it.each([
    { smiles: "CC=CC", expected: [1] },
    { smiles: "C/C=C/C", expected: [] },
    { smiles: "CC=CC/C=C/C", expected: [1] }
  ])("build_document preserves input E/Z through default render/export: $smiles", async ({ smiles, expected }) => {
    const client = await connect();
    const result = await client.callTool({ name: "build_document", arguments: { smiles } });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    const nativeJson = textBlocks(result.content)[1]!;
    const molecule = JSON.parse(nativeJson).pages[0].objects[0] as MoleculeObject;
    const eitherIndices = (bonds: readonly { stereo?: string }[]) =>
      bonds.flatMap((bond, index) => bond.stereo === "either" ? [index] : []);
    expect(eitherIndices(molecule.bonds)).toEqual(expected);
    expect(eitherIndices(parseMolfileGraph(molecule.structure).bonds)).toEqual(expected);
    expect(molecule.structure).toContain(`  2  3  2  ${expected.length ? 3 : 0}`);
    const rendered = await client.callTool({ name: "render_document", arguments: {
      documentJson: nativeJson, format: "svg"
    } });
    expect(rendered.isError, JSON.stringify(rendered)).not.toBe(true);
    expect(jsonPayload(rendered.content).molecules).toEqual([
      expect.objectContaining({ canonicalSmiles: smiles, unspecifiedDoubleBonds: expected.length })
    ]);
    const exported = await client.callTool({ name: "export_structure", arguments: { smiles, format: "smi" } });
    expect(exported.isError, JSON.stringify(exported)).not.toBe(true);
    expect(textBlocks(exported.content)[1]!.split("\t")[0]).toBe(smiles);
  }, 60_000);

  it.each([
    { labels: { above: Array(7).fill("x") }, field: "above", limit: "6 entry limit" },
    { labels: { below: Array(7).fill("x") }, field: "below", limit: "6 entry limit" },
    { labels: { caption: "x".repeat(301) }, field: "caption", limit: "300 character limit" },
    { labels: { caption: "" }, field: "caption", limit: "non-empty" },
    { labels: { caption: " \t" }, field: "caption", limit: "non-empty" },
    { labels: { conditions: "x".repeat(2001) }, field: "conditions", limit: "2000 character combined limit" },
    { labels: { above: ["x".repeat(2001)] }, field: "above", limit: "2000 character combined limit" },
    { labels: { below: ["x".repeat(2001)] }, field: "below", limit: "2000 character combined limit" },
    { labels: { above: ["x".repeat(900)], below: ["x".repeat(900)], caption: "x".repeat(100), conditions: "x".repeat(101) }, field: "above + below + caption + conditions", limit: "2000 character combined limit" }
  ])("rejects reaction labels exceeding $field $limit before invoking the CLI", async ({ labels, field, limit }) => {
    let called = false;
    const client = await connect({ commands: { reaction: async () => { called = true; return 0; } } });
    const result = await client.callTool({ name: "render_reaction", arguments: { reactionSmiles: "CCO>>CCO", ...labels } });
    expect(result.isError).toBe(true);
    const error = textBlocks(result.content).join("\n");
    expect(error).toContain(field);
    expect(error).toContain(limit);
    expect(called).toBe(false);
  });

  it("accepts reaction labels at the count, caption and combined length limits", async () => {
    let called = false;
    const client = await connect({ commands: { reaction: async (_argv, io) => {
      called = true; io.stdout(JSON.stringify({ name: "reaction", ok: true })); return 0;
    } } });
    const result = await client.callTool({ name: "render_reaction", arguments: {
      reactionSmiles: "CCO>>CCO", above: Array(6).fill("x".repeat(100)), below: Array(6).fill("x".repeat(100)),
      caption: "x".repeat(300), conditions: "x".repeat(500)
    } });
    expect(result.isError).not.toBe(true);
    expect(called).toBe(true);
  });

  it("builds inline native JSON and renders inline/path inputs with isolated output directories", async () => {
    const client = await connect();
    const built = await client.callTool({ name: "build_document", arguments: { smiles: "C1CCC2CCCCC2C1" } });
    expect(built.isError).not.toBe(true);
    const json = jsonPayload(built.content);
    expect(json.molecules).toEqual([expect.objectContaining({ rings: expect.arrayContaining([
      expect.objectContaining({ size: 6, center: { x: expect.any(Number), y: expect.any(Number) } })
    ]) })]);
    const blocks = textBlocks(built.content);
    const nativeJson = blocks[1]!;
    expect(JSON.parse(nativeJson).schema).toBe("chemdraft.document.v1");
    const inline = await client.callTool({ name: "render_document", arguments: { documentJson: nativeJson, format: "both", width: 160 } });
    expect(inline.isError, JSON.stringify(inline)).not.toBe(true);
    expect(imageBytes(inline.content).readUInt32BE(16)).toBe(160);
    expect(textBlocks(inline.content)[1]).toContain("<svg");
    expect(jsonPayload(inline.content).molecules).toEqual([
      expect.objectContaining({ canonicalSmiles: "C1CCC2CCCCC2C1", stereoCenters: 0, exportWarnings: [] })
    ]);
    const fromPath = await client.callTool({ name: "render_document", arguments: { documentPath: json.document, format: "pdf" } });
    expect(fromPath.isError).not.toBe(true);
    expect(fromPath.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "resource", resource: expect.objectContaining({ mimeType: "application/pdf" }) })
    ]));
    const again = await client.callTool({ name: "build_document", arguments: { smiles: "C1CCC2CCCCC2C1" } });
    expect(dirname(jsonPayload(again.content).document as string)).not.toBe(dirname(json.document as string));
    const saved = await client.callTool({ name: "render_document", arguments: { documentJson: nativeJson, format: "chemdraft" } });
    expect(saved.isError).not.toBe(true);
    expect(textBlocks(saved.content)[1]).toContain("<CDXML");
  }, 60_000);

  it("rejects ambiguous, malformed and oversized document inputs", async () => {
    const client = await connect();
    for (const args of [{}, { documentPath: "input.json", documentJson: "{}" },
      { documentJson: "{bad" }, { documentJson: "{}" }, { documentJson: " ".repeat(5*1024*1024+1) }]) {
      const result = await client.callTool({ name: "render_document", arguments: args });
      expect(result.isError).toBe(true);
    }
  });

  it("renders aspirin with an MCP image block", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "render_structure",
      arguments: { smiles: "CC(=O)Oc1ccccc1C(=O)O" }
    });
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result.content)).toContain('"type":"image"');
    expect(JSON.stringify(result.content)).toContain('"mimeType":"image/png"');
    // Real renders can pay cold engine/module-worker loading after idle teardown; retain the
    // generous Windows test budget separately from the worker's layout deadline.
  }, 60_000);

  it("forwards the newly exposed options using the CLI's exact flag names", async () => {
    const calls: Partial<Record<"render" | "grid" | "reaction" | "nmr" | "name", string[]>> = {};
    const capture = (name: keyof typeof calls): CliCommand => async (argv, io) => {
      calls[name] = [...argv];
      io.stdout(JSON.stringify({ name, ok: true }));
      return 0;
    };
    const client = await connect({
      commands: {
        render: capture("render"),
        grid: capture("grid"),
        reaction: capture("reaction"),
        nmr: capture("nmr"),
        name: capture("name")
      }
    });

    await client.callTool({
      name: "render_structure",
      arguments: { smiles: "CCO", padding: 9, bondLength: 31 }
    });
    await client.callTool({
      name: "render_grid",
      arguments: {
        items: [{ name: "ethanol", smiles: "CCO" }],
        format: "svg",
        padding: 7,
        gutter: 11,
        background: "transparent"
      }
    });
    await client.callTool({
      name: "render_reaction",
      arguments: {
        reactants: ["CCO"],
        agents: [],
        products: ["CC=O"],
        above: ["catalyst", "reagent"], below: ["CH2Cl2"], caption: "note",
        format: "svg",
        background: "transparent"
      }
    });
    await client.callTool({
      name: "predict_nmr",
      arguments: { smiles: "CCO", statistic: "mean", ignoreLabileHydrogens: true }
    });
    await client.callTool({
      name: "name_to_structure",
      arguments: { name: "aspirin", allowAmbiguous: true }
    });

    expect(calls.render).toEqual(expect.arrayContaining(["--padding", "9", "--bond-length", "31"]));
    expect(calls.grid).toEqual(expect.arrayContaining([
      "--padding", "7", "--gutter", "11", "--background", "transparent"
    ]));
    expect(calls.grid?.find((value) => value.endsWith(".svg"))).toBeDefined();
    expect(calls.reaction).toEqual(expect.arrayContaining(["--background", "transparent", "--above", "catalyst", "reagent", "--below", "CH2Cl2", "--caption", "note"]));
    expect(calls.reaction?.slice(calls.reaction.indexOf("--above"), calls.reaction.indexOf("--above") + 4)).toEqual(["--above", "catalyst", "--above", "reagent"]);
    expect(calls.reaction?.find((value) => value.endsWith(".svg"))).toBeDefined();
    expect(calls.nmr).toEqual(expect.arrayContaining(["--statistic", "mean", "--ignore-labile"]));
    expect(calls.name).toContain("--allow-ambiguous");
  });

  it("isolates concurrent enantiomer renders in separate per-call directories", async () => {
    const client = await connect();
    const left = "C[C@H](N)C(=O)O";
    const right = "C[C@@H](N)C(=O)O";
    const [leftResult, rightResult] = await Promise.all([
      client.callTool({ name: "render_structure", arguments: { smiles: left } }),
      client.callTool({ name: "render_structure", arguments: { smiles: right } })
    ]);
    const leftReference = await client.callTool({
      name: "render_structure",
      arguments: { smiles: left }
    });
    const rightReference = await client.callTool({
      name: "render_structure",
      arguments: { smiles: right }
    });

    expect(leftResult.isError).not.toBe(true);
    expect(rightResult.isError).not.toBe(true);
    expect(imageBytes(leftResult.content)).toEqual(imageBytes(leftReference.content));
    expect(imageBytes(rightResult.content)).toEqual(imageBytes(rightReference.content));
    expect(imageBytes(leftResult.content)).not.toEqual(imageBytes(rightResult.content));

    const leftPath = (jsonPayload(leftResult.content).files as string[])[0]!;
    const rightPath = (jsonPayload(rightResult.content).files as string[])[0]!;
    expect(dirname(leftPath)).not.toBe(dirname(rightPath));
  }, 60_000);

  it("serializes two concurrent tool calls and lets both succeed", async () => {
    let active = 0;
    let maximumActive = 0;
    const stereo: CliCommand = async (argv, io) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
      io.stdout(JSON.stringify({ ok: true, smiles: argv[1] }));
      active -= 1;
      return 0;
    };
    const client = await connect({ commands: { stereo } });
    const [alanine, ethanol] = await Promise.all([
      client.callTool({ name: "check_stereo", arguments: { smiles: "C[C@H](N)C(=O)O" } }),
      client.callTool({ name: "check_stereo", arguments: { smiles: "CCO" } })
    ]);
    expect(alanine.isError).not.toBe(true);
    expect(ethanol.isError).not.toBe(true);
    expect(maximumActive).toBe(1);
  });

  it("retries default temp-root creation after an injected mkdtemp failure", async () => {
    let attempts = 0;
    const flakyMkdtemp = (async (prefix: string) => {
      attempts += 1;
      if (attempts === 1) throw new Error("injected mkdtemp failure");
      return mkdtemp(prefix);
    }) as typeof mkdtemp;
    const client = await connect({ mkdtemp: flakyMkdtemp });

    const first = await client.callTool({ name: "check_stereo", arguments: { smiles: "CCO" } });
    const second = await client.callTool({ name: "check_stereo", arguments: { smiles: "CCO" } });
    expect(first.isError).toBe(true);
    expect(textBlocks(first.content).join("\n")).toContain("injected mkdtemp failure");
    expect(second.isError).not.toBe(true);
    expect(attempts).toBe(3); // failed root, successful root, then the successful call directory
  }, 60_000);

  it("removes per-call directories older than 24 hours at startup and at most once a minute", async () => {
    const sandbox = await mkdtemp(join(tmpdir(), "chemdraft-mcp-retention-test-"));
    temporaryDirectories.push(sandbox);
    const serverRoot = join(sandbox, "chemdraft-mcp", "server-root");
    const oldCall = join(serverRoot, "call-old");
    const recentCall = join(serverRoot, "call-recent");
    await mkdir(oldCall, { recursive: true });
    await mkdir(recentCall, { recursive: true });
    let now = Date.now();
    await utimes(oldCall, new Date(now - 25 * 60 * 60 * 1000), new Date(now - 25 * 60 * 60 * 1000));
    await utimes(recentCall, new Date(now - 23 * 60 * 60 * 1000), new Date(now - 23 * 60 * 60 * 1000));
    const injectedMkdtemp = (async (prefix: string) =>
      prefix.endsWith("server-") ? serverRoot : mkdtemp(prefix)) as typeof mkdtemp;
    const client = await connect({
      mkdtemp: injectedMkdtemp,
      now: () => now,
      tempDirectory: () => sandbox
    });

    const first = await client.callTool({ name: "check_stereo", arguments: { smiles: "CCO" } });
    expect(first.isError).not.toBe(true);
    await expect(access(oldCall)).rejects.toThrow();
    await expect(access(recentCall)).resolves.toBeUndefined();

    const newlyOldCall = join(serverRoot, "call-newly-old");
    await mkdir(newlyOldCall);
    await utimes(
      newlyOldCall,
      new Date(now - 25 * 60 * 60 * 1000),
      new Date(now - 25 * 60 * 60 * 1000)
    );
    await client.callTool({ name: "check_stereo", arguments: { smiles: "CCO" } });
    await expect(access(newlyOldCall)).resolves.toBeUndefined();
    now += 60_001;
    await client.callTool({ name: "check_stereo", arguments: { smiles: "CCO" } });
    await expect(access(newlyOldCall)).rejects.toThrow();
  }, 60_000);

  it("keeps tool calls successful when cleanup entries disappear", async () => {
    const sandbox = await mkdtemp(join(tmpdir(), "chemdraft-mcp-cleanup-race-test-"));
    temporaryDirectories.push(sandbox);
    const parent = join(sandbox, "chemdraft-mcp");
    const readdirRaceRoot = join(parent, "server-readdir-race");
    const statRaceRoot = join(parent, "server-stat-race");
    await mkdir(readdirRaceRoot, { recursive: true });
    await mkdir(join(statRaceRoot, "call-stat-race"), { recursive: true });
    const missing = Object.assign(new Error("injected cleanup race"), { code: "ENOENT" });
    const injectedReaddir = (async (path, options) => {
      if (path === readdirRaceRoot) throw missing;
      return readdir(path, options as never);
    }) as typeof readdir;
    const injectedStat = (async (path, options) => {
      if (path === join(statRaceRoot, "call-stat-race")) throw missing;
      return stat(path, options);
    }) as typeof stat;
    const stereo: CliCommand = async (_argv, io) => {
      io.stdout(JSON.stringify({ ok: true, smiles: "CCO" }));
      return 0;
    };
    const client = await connect({
      readdir: injectedReaddir,
      stat: injectedStat,
      tempDirectory: () => sandbox,
      commands: { stereo }
    });

    const result = await client.callTool({ name: "check_stereo", arguments: { smiles: "CCO" } });

    expect(result.isError).not.toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({ ok: true, smiles: "CCO" });
  }, 60_000);

  it("removes old empty server roots but never its own root", async () => {
    const sandbox = await mkdtemp(join(tmpdir(), "chemdraft-mcp-empty-root-test-"));
    temporaryDirectories.push(sandbox);
    const parent = join(sandbox, "chemdraft-mcp");
    const oldEmptyRoot = join(parent, "server-old-empty");
    const currentRoot = join(parent, "server-current");
    await mkdir(oldEmptyRoot, { recursive: true });
    await mkdir(currentRoot, { recursive: true });
    const oldTime = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await utimes(oldEmptyRoot, oldTime, oldTime);
    await utimes(currentRoot, oldTime, oldTime);
    const injectedMkdtemp = (async (prefix: string) =>
      prefix.endsWith("server-") ? currentRoot : mkdtemp(prefix)) as typeof mkdtemp;
    const stereo: CliCommand = async (_argv, io) => {
      io.stdout(JSON.stringify({ ok: true, smiles: "CCO" }));
      return 0;
    };
    const client = await connect({
      mkdtemp: injectedMkdtemp,
      tempDirectory: () => sandbox,
      commands: { stereo }
    });

    const result = await client.callTool({ name: "check_stereo", arguments: { smiles: "CCO" } });

    expect(result.isError).not.toBe(true);
    await expect(access(oldEmptyRoot)).rejects.toThrow();
    await expect(access(currentRoot)).resolves.toBeUndefined();
  }, 60_000);

  it("returns rendered SVG markup inline along with its output path", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "render_structure",
      arguments: { smiles: "CC(=O)Oc1ccccc1C(=O)O", format: "svg" }
    });
    expect(result.isError).not.toBe(true);
    expect((jsonPayload(result.content).files as string[])[0]).toMatch(/\.svg$/);
    expect(textBlocks(result.content).some((text) => text.includes("<svg"))).toBe(true);
  }, 60_000);

  it("returns grid and reaction SVG markup inline", async () => {
    const client = await connect();
    const [grid, reaction] = await Promise.all([
      client.callTool({
        name: "render_grid",
        arguments: {
          items: [{ name: "aspirin", smiles: "CC(=O)Oc1ccccc1C(=O)O" }],
          format: "svg",
          padding: 8
        }
      }),
      client.callTool({
        name: "render_reaction",
        arguments: { reactants: ["CCO"], products: ["CC=O"], format: "svg" }
      })
    ]);
    for (const result of [grid, reaction]) {
      expect(result.isError).not.toBe(true);
      expect(textBlocks(result.content).some((text) => text.includes("<svg"))).toBe(true);
    }
  }, 60_000);

  it.each(["cdxml", "mol", "sdf", "smi"] as const)(
    "returns %s export contents inline along with the path",
    async (format) => {
      const client = await connect({ env: {} });
      const result = await client.callTool({
        name: "export_structure",
        arguments: { smiles: "CC(=O)Oc1ccccc1C(=O)O", format }
      });
      expect(result.isError).not.toBe(true);
      expect(jsonPayload(result.content).out).toMatch(new RegExp(`\\.${format}$`));
      expect(jsonPayload(result.content)).not.toHaveProperty("styleReference");
      expect(textBlocks(result.content).length).toBeGreaterThan(1);
      if (format === "mol" || format === "sdf") {
        const contents = textBlocks(result.content).find(text => /V(?:2000|3000)/.test(text))!;
        expect(contents).toBeTruthy();
        const graph = parseMolfileGraph(contents);
        expect(molfileCoordinateScale(graph.atoms, graph.bonds, 1.5, 28).medianBondLength).toBeCloseTo(1.5, 3);
      }
    },
    60_000
  );

  it("styles CDXML exports with the reference named in the server's environment", async () => {
    const directory = await mkdtemp(join(tmpdir(), "chemdraft-mcp-style-"));
    temporaryDirectories.push(directory);
    const reference = join(directory, "reference.cdxml");
    await writeFile(reference, '<?xml version="1.0"?><CDXML BondLength="14.4" LabelSize="10"><page id="1"/></CDXML>');
    vi.stubEnv(CDXML_STYLE_REFERENCE_ENV, reference);
    try {
      const client = await connect();
      const result = await client.callTool({ name: "export_structure", arguments: { smiles: "CCO", format: "cdxml" } });
      expect(result.isError).not.toBe(true);
      expect(jsonPayload(result.content)).toMatchObject({
        ok: true, styleReference: { path: reference, source: "environment" }
      });
      expect(textBlocks(result.content).join("\n")).toContain('BondLength="14.4"');
    } finally {
      vi.unstubAllEnvs();
    }
  }, 60_000);

  it("uses the argument in preference to the server environment and reports its source", async () => {
    const directory = await mkdtemp(join(tmpdir(), "chemdraft-mcp-style-"));
    temporaryDirectories.push(directory);
    const reference = join(directory, "argument.CDXML");
    await writeFile(reference, '<CDXML BondLength="20" LabelSize="11"><page id="1"/></CDXML>');
    const client = await connect({ env: { [CDXML_STYLE_REFERENCE_ENV]: join(directory, "missing.cdxml") } });
    const result = await client.callTool({
      name: "export_structure",
      arguments: { smiles: "CCO", format: "cdxml", styleReference: reference, outDir: directory }
    });
    expect(result.isError).not.toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({
      ok: true, styleReference: { path: reference, source: "argument" }
    });
    expect(textBlocks(result.content).join("\n")).toContain('BondLength="20"');
  }, 60_000);

  it("preserves the reference report when a CDXML export fails after validation", async () => {
    const directory = await mkdtemp(join(tmpdir(), "chemdraft-mcp-style-"));
    temporaryDirectories.push(directory);
    const reference = join(directory, "reference.cdxml");
    await writeFile(reference, '<CDXML BondLength="20"/>');
    const client = await connect({ env: {} });
    const result = await client.callTool({
      name: "export_structure",
      arguments: { smiles: "C1CC", format: "cdxml", styleReference: reference, outDir: directory }
    });
    expect(result.isError).toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({
      ok: false, styleReference: { path: reference, source: "argument" }
    });
  }, 60_000);

  it.for([
    ["missing.cdxml", "no such file"],
    ["directory.cdxml", "it is not a regular file"],
    ["reference.txt", "does not have a .cdxml extension"],
    ["reference.cdx", "does not have a .cdxml extension"],
    ["linked.cdxml", "it is a symbolic link"],
    ["sub/../reference.cdxml", "parent traversal"],
    ["large.cdxml", "input limit"],
    ["broken.cdxml", "not well-formed XML"],
    ["other.cdxml", "no top-level <CDXML> element"],
    ["invalid-style.cdxml", 'BondLength="0" is not a usable value'],
    ["deep.cdxml", "Maximum nested tags exceeded"]
  ] as const)("rejects styleReference %s before creating output", async ([name, reason], context) => {
    const directory = await mkdtemp(join(tmpdir(), "chemdraft-mcp-style-"));
    temporaryDirectories.push(directory);
    const valid = '<CDXML BondLength="20"><page id="1"/></CDXML>';
    const fallback = join(directory, "fallback.cdxml");
    await writeFile(fallback, valid);
    await writeFile(join(directory, "reference.cdxml"), valid);
    await writeFile(join(directory, "reference.txt"), valid);
    await mkdir(join(directory, "directory.cdxml"));
    await writeFile(join(directory, "large.cdxml"), valid);
    await truncate(join(directory, "large.cdxml"), MAX_STYLE_REFERENCE_BYTES + 1);
    await writeFile(join(directory, "broken.cdxml"), "<CDXML><page></CDXML>");
    await writeFile(join(directory, "other.cdxml"), "<svg/>");
    await writeFile(join(directory, "invalid-style.cdxml"), '<CDXML BondLength="0"/>');
    await writeFile(join(directory, "deep.cdxml"), `<CDXML>${"<group>".repeat(150)}${"</group>".repeat(150)}</CDXML>`);
    await writeFile(join(directory, "reference.cdx"), valid);
    if (name === "linked.cdxml") {
      try {
        await symlink(join(directory, "reference.cdxml"), join(directory, "linked.cdxml"));
      } catch (error) {
        // Windows without Developer Mode or the symlink privilege cannot create one.
        if (["EPERM", "EACCES", "ENOSYS"].includes((error as NodeJS.ErrnoException).code ?? "")) {
          context.skip("this platform cannot create symbolic links without extra privileges");
        }
        throw error;
      }
    }

    const outDir = join(directory, "output");
    const client = await connect({ env: { [CDXML_STYLE_REFERENCE_ENV]: fallback } });
    // Keep ".." in the input so the shared validator sees the actual path the caller supplied.
    const styleReference = `${directory}/${name}`;
    const result = await client.callTool({
      name: "export_structure",
      arguments: { smiles: "CCO", format: "cdxml", styleReference, outDir }
    });
    expect(result.isError).toBe(true);
    expect(textBlocks(result.content)[0]).toContain(styleReference);
    expect(textBlocks(result.content)[0]).toContain(reason);
    await expect(access(outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("accepts a styleReference whose name the output-filename rules would refuse", async () => {
    const directory = await mkdtemp(join(tmpdir(), "chemdraft-mcp-style-"));
    temporaryDirectories.push(directory);
    // An existing input: spaces, a comma and a tilde (as in a Windows 8.3 short name) are all fine.
    for (const name of ["ACS 1996, house style.CDXML", "STYLE~1.CDX"]) {
      const reference = join(directory, name);
      await writeFile(reference, '<CDXML BondLength="20"><page id="1"/></CDXML>');
      const client = await connect({ env: {} });
      const result = await client.callTool({
        name: "export_structure",
        arguments: { smiles: "CCO", format: "cdxml", styleReference: reference, outDir: join(directory, "out") }
      });
      expect(result.isError, textBlocks(result.content)[0]).not.toBe(true);
      expect(jsonPayload(result.content)).toMatchObject({ ok: true, styleReference: { path: reference, source: "argument" } });
    }
  }, 60_000);

  it("ignores the environment for other formats and rejects an explicit style argument for them", async () => {
    const client = await connect({ env: { [CDXML_STYLE_REFERENCE_ENV]: "missing.cdxml" } });
    const request = { name: "export_structure", arguments: { smiles: "CCO", format: "mol" } };
    const plain = await client.callTool(request);
    expect(plain.isError).not.toBe(true);
    expect(jsonPayload(plain.content)).not.toHaveProperty("styleReference");
    const refused = await client.callTool({
      ...request, arguments: { ...request.arguments, styleReference: "style.cdxml" }
    });
    expect(refused.isError).toBe(true);
    expect(textBlocks(refused.content)[0]).toContain("styleReference applies only to CDXML exports");
  }, 60_000);

  it("returns PDF exports as embedded resources along with the path", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "export_structure",
      arguments: { smiles: "CCO", format: "pdf" }
    });
    expect(result.isError).not.toBe(true);
    expect(jsonPayload(result.content).out).toMatch(/\.pdf$/);
    expect(result.content).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "resource",
        resource: expect.objectContaining({ mimeType: "application/pdf", blob: expect.any(String) })
      })
    ]));
  }, 60_000);

  it("rejects a returned file payload larger than 5 MB with actionable guidance", async () => {
    const client = await connect({
      readFile: (async () => Buffer.alloc(5 * 1024 * 1024 + 1)) as unknown as typeof readFile
    });
    const result = await client.callTool({
      name: "render_structure",
      arguments: { smiles: "CCO" }
    });
    expect(result.isError).toBe(true);
    expect(textBlocks(result.content).join("\n")).toContain("smaller width");
  }, 60_000);

  it("reports L-alanine as S", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "check_stereo",
      arguments: { smiles: "C[C@H](N)C(=O)O" }
    });
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result.content)).toContain('\\"descriptor\\":\\"S\\"');
  });

  it("reports E double-bond stereochemistry", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "check_stereo",
      arguments: { smiles: "C/C=C/C" }
    });
    expect(result.isError).not.toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({
      doubleBonds: [{ bondIndex: 1, descriptor: "E" }]
    });
  });

  it("preserves array-supplied salts and reports the agent display text", async () => {
    const client = await connect();
    const salt = "[Na+].[O-]C(=O)C";
    const result = await client.callTool({
      name: "render_reaction",
      arguments: {
        reactants: [salt],
        agents: ["OS(=O)(=O)O"],
        products: ["CC(=O)O"]
      }
    });
    expect(result.isError).not.toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({
      reactants: [salt],
      agentTexts: [{ text: "H2SO4", source: "formula" }]
    });
  }, 120_000);

  it("keeps not-requested analysis fields distinct in MCP output", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "analyze_structure",
      arguments: { smiles: "CCO", methods: ["rdkit.composition"] }
    });
    expect(result.isError).not.toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({
      summary: { logP: { value: null, status: "not-requested" } }
    });
  }, 120_000);

  it("declines unknown-order chemistry in MCP analysis with no fallback numbers", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "analyze_structure", arguments: {
      smiles: "C~C", methods: ["rdkit.composition", "rdkit.average-mass", "rdkit.monoisotopic-mass", "rdkit.canonical-smiles"]
    } });
    expect(result.isError).not.toBe(true);
    expect(jsonPayload(result.content)).toMatchObject({
      summary: {
        formula: { value: null, status: "unsupported" },
        averageMass: { value: null, status: "unsupported" },
        monoisotopicMass: { value: null, status: "unsupported" },
        canonicalSmiles: { value: null, status: "unsupported" },
        logP: { value: null, status: "not-requested" }
      },
      run: { status: "unsupported", warnings: [expect.objectContaining({ code: "structure.unknown_bond_order" })] }
    });
  });

  it("surfaces bad-SMILES CLI errors as MCP errors", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "render_structure",
      arguments: { smiles: "not a smiles" }
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("not a smiles");
  });
});

describe("desktop, CLI and MCP agree on electron-mark owners", () => {
  // apps/desktop/src/electronMarkSurfaceOwner.test.ts pins the desktop answer for the same drawing.
  type OwnerBatch = typeof committedElectronMarkAssignments;

  /** The batch's pages and maps, and the maps at the codec boundary. */
  function expectOwnersHandedToCodec(spy: ReturnType<typeof vi.fn<OwnerBatch>>) {
    expect(spy.mock.calls.map(([page]) => page.id)).toStrictEqual([...electronMarkSurfacePageIds]);
    const maps = spy.mock.results.map(result => {
      if (result.type !== "return") throw new Error("The owner batch threw.");
      return result.value.anchorByMarkId;
    });
    expect(maps[0]).toStrictEqual(new Map(electronMarkSurfaceCommittedOwners));
    // The raw pass on the same page argument still gives `m` to oxygen: the commit rule floats it.
    expect(nativeElectronMarkAssignments(spy.mock.calls[0]![0]).anchorByMarkId.get("m"))
      .toStrictEqual(electronMarkSurfaceRawOwners.get("m"));
    const exports = vi.mocked(exportDocumentToCdxml).mock.calls;
    expect(exports).toHaveLength(1);
    const owners = exports[0]![1]?.electronMarkOwners;
    expect(owners).toHaveLength(2);
    expect(owners![0]).toBe(maps[0]);
    expect(owners![1]).toBe(maps[1]);
  }

  /** One lone-pair graphic whose `<represent>` names oxygen's node: the file's only `Element="8"` node,
   * which is also the end (`E`) of the one bond in that node's fragment. */
  function expectLonePairOnOxygen(contents: string) {
    const descendants = (node: CdxElement): CdxElement[] => [node, ...node.kids.flatMap(descendants)];
    const all = descendants(cdxElementFromOrderedTree(new XMLParser({ preserveOrder: true,
      ignoreAttributes: false, attributeNamePrefix: "", trimValues: false }).parse(contents)));
    const oxygens = all.filter(node => node.name === "n" && node.attrs.Element === "8");
    expect(oxygens).toHaveLength(1);
    const oxygenId = oxygens[0]!.attrs.id;
    expect(oxygenId).toBeTruthy();
    const fragments = all.filter(node => node.name === "fragment" && node.kids.includes(oxygens[0]!));
    expect(fragments).toHaveLength(1);
    const bonds = fragments[0]!.kids.filter(node => node.name === "b");
    expect(bonds).toHaveLength(1);
    expect(bonds[0]!.attrs.E).toBe(oxygenId);
    const graphics = all.filter(node => node.name === "graphic" && node.attrs.SymbolType === "LonePair");
    expect(graphics).toHaveLength(1);
    const represents = graphics[0]!.kids.filter(node => node.name === "represent");
    expect(represents).toHaveLength(1);
    expect(represents[0]!.attrs.object).toBe(oxygenId);
  }

  /** The file is the plain exporter's bytes, links the lone pair to oxygen and keeps the atom fields. */
  async function expectSavedFile(file: string, input: string) {
    const contents = await readFile(file, "utf8");
    const loaded = (await loadAgentDocument(input)).document;
    if (!loaded) throw new Error("The input did not load.");
    expect(contents).toBe(exportDocumentToCdxml(loaded).contents);
    expectLonePairOnOxygen(contents);
    const reopened = openChemDraftPayload(contents).document;
    if (!reopened) throw new Error("The saved envelope has no native document.");
    expect(electronMarkSurfaceAtomFieldsOf(reopened)).toStrictEqual(electronMarkSurfaceAtomFields);
  }

  const smilesOf = (molecules: unknown) => {
    if (!Array.isArray(molecules)) throw new Error("Expected molecule results.");
    return Object.fromEntries(molecules.map((row: { objectId: string; canonicalSmiles: string | null }) =>
      [row.objectId, row.canonicalSmiles]));
  };

  it("the CLI native save hands each page's commit owners to the codec without changing a byte", async () => {
    const spy = vi.fn<OwnerBatch>(committedElectronMarkAssignments);
    vi.mocked(exportDocumentToCdxml).mockClear();
    const directory = await mkdtemp(join(tmpdir(), "chemdraft-mark-owners-"));
    temporaryDirectories.push(directory);
    const input = join(directory, "input.json");
    await writeFile(input, serializeDocument(electronMarkSurfaceDocument()));
    const out = join(directory, "owners.chemdraft");
    const lines: string[] = [];
    const io: CliIo = { stdout: line => lines.push(line), stderr: () => {} };
    expect(await runRenderDocumentCommand(["--document", input, "--out", out, "--format", "chemdraft"], io,
      { committedOwners: spy })).toBe(0);
    const result = JSON.parse(lines.at(-1)!) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    expectOwnersHandedToCodec(spy);
    await expectSavedFile(out, input);
    expect(smilesOf(result.molecules)).toStrictEqual(electronMarkSurfaceSmiles);
  });

  it("the MCP native save hands each page's commit owners to the codec without changing a byte", async () => {
    const spy = vi.fn<OwnerBatch>(committedElectronMarkAssignments);
    vi.mocked(exportDocumentToCdxml).mockClear();
    const outDir = await mkdtemp(join(tmpdir(), "chemdraft-mark-owners-mcp-"));
    temporaryDirectories.push(outDir);
    const client = await connect({ commands: {
      renderDocument: (argv, io) => runRenderDocumentCommand(argv, io, { committedOwners: spy })
    } });
    const result = await client.callTool({ name: "render_document", arguments: {
      documentJson: serializeDocument(electronMarkSurfaceDocument()), format: "chemdraft", outDir } });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    const payload = jsonPayload(result.content);
    expect(payload.files).toStrictEqual([expect.any(String)]);
    const file = (payload.files as string[])[0]!;
    expectOwnersHandedToCodec(spy);
    // The server writes the inline document beside its output, in a per-call folder under outDir.
    const callFolder = relative(outDir, dirname(file));
    expect(callFolder !== "" && !callFolder.startsWith("..") && !isAbsolute(callFolder), callFolder).toBe(true);
    await expectSavedFile(file, join(dirname(file), "input.json"));
    expect(smilesOf(payload.molecules)).toStrictEqual(electronMarkSurfaceSmiles);
  });
});
