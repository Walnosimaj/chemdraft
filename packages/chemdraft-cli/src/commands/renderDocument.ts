import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname } from "node:path";
import { exportDocumentToCdxml } from "@chemdraft/cdx-compat";
import { isEngineDocument, NativeDocumentBaselineAppVersion, parseDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { assertMolfileHasKnownBondOrders, committedElectronMarkAssignments, exportPageGrownToContent, nativeMoleculeExportWarnings,
  stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { ensureSvgFontsLoaded, exportDocumentToSvg, type ExportWarning } from "@chemdraft/export-engine";
import { DocumentStyleScale } from "@chemdraft/layout-engine";
import { perceiveStereoCentersFromMolfile } from "@chemdraft/ocl-adapter";
import { numericOption, parseOptions, stringOption } from "../args";
import { figureStyleHelp, figureStyleOptions, figureStyleResult, parseFigureStyle, validateFigureDpi } from "../figureStyle";
import { canonicalSmiles, cropDocumentSvgToContent, currentMoleculeIdentityMolfile, documentWithPhysicalStyle, renderDefaults,
  stereoCenterCounts, svgToPng, validateRasterWidth } from "../document";
import { loadAgentDocument, validateDocumentOutputPath } from "../documentInput";
import { installNodeEngines } from "../engine";
import { installNodeRendering } from "../nodeRendering";
import { CliUsageError, cliExitCode, defaultCliIo, handleCliError, writeJsonLine,
  writeProgress, type CliIo } from "../output";
import { flattenSvgPictures, headlessSvgPictureWarnings, rasterizeSvgPictureWithResvg } from "../svgPictureRaster";
import { withPdfDom } from "./export";
import { perceiveDoubleBondStereo } from "./stereo";

export type DocumentRenderFormat = "svg" | "png" | "pdf" | "chemdraft" | "both";
const renderDocumentOptions = {
  ...figureStyleOptions,
  "--bond-length": { kind: "value" },
  "--document": { kind: "value" }, "--out": { kind: "value" }, "--format": { kind: "value" },
  "--width": { kind: "value" }, "--background": { kind: "value" }, "--padding": { kind: "value" },
  "--help": { kind: "boolean" }
} as const;
export const renderDocumentHelp = `Render editable native JSON or a ChemDraft envelope with the shared document exporter.
Usage: pnpm -s chemdraft render-document --document <file> --out <file>
${figureStyleHelp}
  --format svg|png|pdf|chemdraft|both  Inferred from extension; both writes SVG and PNG
  --width <px>                       PNG width, 16–4000 (default 600)
  --background white|transparent     SVG/PNG background (default white)
  --padding <px>                     SVG/PNG crop padding (default 24)
SVG/PNG/PDF render the first page. SVG/PNG crop to content; PDF draws the page, grown where content
reaches past it as the app's Page export grows it. ChemDraft retains every page.
Input limit: 5 MB, 100 pages, 2000 objects/page, 500 heavy atoms/molecule, 2000 atoms/molecule, 4000 bonds/molecule.
Result: canonical SMILES and stereo counts per molecule, minAppVersion, documentWarnings and every export warning.
Unparseable invalid drawings still write; chemistryStatus is unverified and SMILES/stereo counts are null.
Exit 0 success, 1 export/chemistry failure (ok:false), 2 invalid input or arguments.`;

async function moleculeResults(document: ChemDraftDocument, warnings: ExportWarning[]) {
  installNodeEngines();
  const molecules = document.pages.flatMap((page) => page.objects.filter(
    (object): object is MoleculeObject => object.type === "molecule"));
  const results = [];
  for (const molecule of molecules) {
    const diagnostics = nativeMoleculeExportWarnings(molecule);
    if (diagnostics.length > 0) {
      // Rendering and native saves preserve the authored graph, including invalid drawings.
      // Never claim canonical identity or stereo counts for a graph we have not verified.
      // Keep the existing unknown-order refusal rather than guessing its chemistry.
      const molfile = stereoPerceptionMolfile(molecule);
      assertMolfileHasKnownBondOrders(molfile);
      let parseable = true;
      try { await canonicalSmiles(molfile, `molecule ${molecule.id}`); }
      catch { parseable = false; }
      if (!parseable) {
        warnings.push(...diagnostics);
        results.push({ objectId: molecule.id, canonicalSmiles: null, chemistryStatus: "unverified" as const,
          stereoCenters: null, unspecifiedStereoCenters: null, unspecifiedDoubleBonds: null });
        continue;
      }
    }
    // Parseable graphs use the identity pass's diagnostics, including its applied nitro
    // charge-separation note, before deciding whether a raw valence warning is still needed.
    const writerWarnings: string[] = [];
    const molfile = (await currentMoleculeIdentityMolfile(molecule, writerWarnings, warnings)).contents;
    warnings.push(...writerWarnings.map((message) => ({ code: "export.molfile_loss", message,
      severity: "warning" as const, objectId: molecule.id })));
    // The helper regenerates the current graph; stored uncertainty flags require a matching CTAB.
    assertMolfileHasKnownBondOrders(molfile);
    // The same RDKit identifiers used by app/CLI exports, with no native/stored-SMILES fallback.
    const canonical = await canonicalSmiles(molfile, `molecule ${molecule.id}`);
    const centers = stereoCenterCounts(perceiveStereoCentersFromMolfile(molfile));
    const doubleBonds = await perceiveDoubleBondStereo(molfile);
    results.push({ objectId: molecule.id, canonicalSmiles: canonical,
      ...centers,
      unspecifiedDoubleBonds: doubleBonds.filter((bond) => bond.descriptor === "unspecified").length });
  }
  return results;
}

export interface RenderDocumentDependencies {
  /** The commit rule for electron-mark owners; tests pass a spy. Defaults to the package function. */
  committedOwners?: typeof committedElectronMarkAssignments;
}

export async function runRenderDocumentCommand(
  argv: readonly string[], io: CliIo = defaultCliIo, dependencies: RenderDocumentDependencies = {}
) {
  const committedOwners = dependencies.committedOwners ?? committedElectronMarkAssignments;
  try {
    if (argv.includes("--help")) { io.stdout(renderDocumentHelp); return cliExitCode.ok; }
    const parsed = parseOptions(argv, renderDocumentOptions);
    const figure = parseFigureStyle(parsed);
    if (parsed.options["--bond-length"] !== undefined) throw new CliUsageError("--bond-length is not supported by render-document.");
    if (parsed.positionals.length) throw new CliUsageError(`Unknown argument "${parsed.positionals[0]}".`);
    const file = stringOption(parsed, "--document"), out = stringOption(parsed, "--out");
    if (!file || !out) throw new CliUsageError("Provide --document and --out.");
    validateDocumentOutputPath(out);
    const extension = extname(out).toLowerCase().slice(1);
    const requested = stringOption(parsed, "--format");
    const format = requested ?? extension;
    if (!["svg", "png", "pdf", "chemdraft", "both"].includes(format)) {
      throw new CliUsageError("--format must be svg, png, pdf, chemdraft or both (or use a matching --out extension).");
    }
    validateFigureDpi(figure, format === "png" || format === "both");
    if (figure.style === "document" && (format === "pdf" || format === "chemdraft")) {
      throw new CliUsageError("--style document requires --format svg, png or both; PDF draws the document's page and ChemDraft saves keep it.");
    }
    if (requested && format !== "both" && ["svg", "png", "pdf", "chemdraft"].includes(extension) && extension !== format) {
      throw new CliUsageError(`--format ${format} conflicts with the --out extension .${extension}.`);
    }
    if (format === "both" && ["pdf", "chemdraft"].includes(extension)) {
      throw new CliUsageError(`--format both conflicts with the --out extension .${extension}.`);
    }
    const background = stringOption(parsed, "--background") ?? renderDefaults.background;
    if (background !== "white" && background !== "transparent") throw new CliUsageError("--background must be white or transparent.");
    const widthValue = stringOption(parsed, "--width");
    const width = widthValue === undefined ? renderDefaults.width : numericOption(widthValue, "--width");
    try { validateRasterWidth(width, "--width"); } catch (error) {
      throw new CliUsageError(error instanceof Error ? error.message : String(error));
    }
    const paddingValue = stringOption(parsed, "--padding");
    const padding = paddingValue === undefined ? renderDefaults.padding : numericOption(paddingValue, "--padding", true);
    const opened = await loadAgentDocument(file);
    const compatibility = {
      minAppVersion: opened.nativeDocumentVersions?.minAppVersion ?? NativeDocumentBaselineAppVersion,
      documentWarnings: opened.warnings
    };
    let document = opened.document!;
    const name = basename(out);
    writeProgress(io, `Rendering document ${file}…`);
    try {
      installNodeRendering();
      const warnings: ExportWarning[] = opened.warnings.map((warning) => ({ ...warning,
        objectId: warning.sourceObjectId, severity: "warning" }));
      if (figure.style === "document") document = await documentWithPhysicalStyle(document, warnings);
      const molecules = await moleculeResults(document, warnings);
      const files: string[] = [];
      let physicalSize: { width: number; height: number } | undefined;
      const save = async (path: string, contents: string | Uint8Array) => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, contents); files.push(path);
      };
      if (format === "chemdraft") {
        // The commit owner of every mark, one map per page in page order, read from the same parsed pages
        // the exporter walks (it parses the same way), so the page index always lines up.
        const parsedDocument = isEngineDocument(document) ? document : parseDocument(document);
        const saved = exportDocumentToCdxml(parsedDocument,
          { electronMarkOwners: parsedDocument.pages.map(page => committedOwners(page).anchorByMarkId) });
        warnings.push(...saved.warnings.map((warning) => ({ ...warning,
          objectId: warning.sourceObjectId, severity: "warning" as const })));
        await save(extension === format ? out : `${out}.${format}`, saved.contents);
      } else if (format === "pdf") {
        // The page grown where its content has outgrown it, as the desktop's Page export draws it: never cropped.
        const paged = exportPageGrownToContent(document);
        const { exportDocumentToPdf } = await import("@chemdraft/export-engine/pdf");
        const pdf = await withPdfDom((domParser) => exportDocumentToPdf(paged, { domParser, rasterizeSvgPicture: rasterizeSvgPictureWithResvg }));
        warnings.push(...pdf.warnings, ...await headlessSvgPictureWarnings(paged, "pdf", pdf.warnings));
        await save(extension === format ? out : `${out}.${format}`, pdf.bytes);
      } else {
        const paged = exportPageGrownToContent(document);
        await ensureSvgFontsLoaded(paged);
        const exported = exportDocumentToSvg(paged, { background: background === "white" ? "#ffffff" : "transparent" });
        warnings.push(...exported.warnings);
        const cropped = paged.pages[0]!.objects.length === 0 && figure.style !== "document" ? undefined
          : cropDocumentSvgToContent(exported.contents, paged, padding, background, true, figure.style);
        const svg = cropped?.svg ?? exported.contents;
        physicalSize = cropped?.viewBox;
        const base = ["svg", "png"].includes(extension) ? out.slice(0, -extname(out).length) : out;
        if (format === "svg" || format === "both") await save(format === "both" ? `${base}.svg` : extension === format ? out : `${out}.svg`, svg);
        if (format === "png" || format === "both") {
          // resvg draws no bitmap inside a nested SVG picture, so each one is flattened to a PNG first.
          const viewBoxWidth = Number(/<svg\b[^>]*\sviewBox="[^"]*?\s([\d.eE+-]+)\s+[\d.eE+-]+"/.exec(svg)?.[1]);
          const pixelsPerUnit = figure.style === "document" ? DocumentStyleScale.pointsPerUnit * (figure.dpi ?? DocumentStyleScale.defaultDpi) / 72
            : viewBoxWidth > 0 ? width / viewBoxWidth : 1;
          const flattened = await flattenSvgPictures(svg, pixelsPerUnit, warnings);
          warnings.push(...await headlessSvgPictureWarnings(paged, "png", warnings));
          await save(format === "both" ? `${base}.png` : extension === format ? out : `${out}.png`, svgToPng(flattened, width, figure.style, figure.dpi));
        }
      }
      if (format !== "chemdraft" && document.pages.length > 1) warnings.push({
        code: "export.first_page_only", severity: "warning", message: "Only the first page was rendered; other pages remain in the source document."
      });
      writeJsonLine(io, { name, ok: true, document: file, files, format, ...compatibility,
        ...figureStyleResult(figure, physicalSize, format === "png" || format === "both"),
        molecules: molecules.map((molecule) => ({ ...molecule,
          exportWarnings: warnings.filter((warning) => warning.objectId === undefined || warning.objectId === molecule.objectId) })),
        warnings: warnings.map((warning) => warning.message), exportWarnings: warnings });
      writeProgress(io, `Wrote ${files.join(", ")}`);
      return cliExitCode.ok;
    } catch (error) {
      writeJsonLine(io, { name, document: file, ok: false, ...compatibility, ...figureStyleResult(figure),
        error: error instanceof Error ? error.message : String(error) });
      return cliExitCode.failed;
    }
  } catch (error) { return handleCliError(error, io, "render-document"); }
}

export const renderDocumentCommand = {
  name: "render-document", summary: "Render styled native documents through the shared exporter.", run: runRenderDocumentCommand
} as const;
