import type { ChemDraftDocument, DocumentPatch } from "@chemdraft/chem-core";
import { z } from "zod";
import { panelReportLimitIssue, PluginPanelReportLimits, snapshotPanelReport } from "./reportLimits";
import {
  boundedHandoffText, PluginAppHandoffLimits, PluginAppHandoffSchemas as legacyHandoffSchemas,
  PluginCompanionPipelineSchema as legacyCompanionPipeline,
  PluginCompanionStepSchema as legacyCompanionStep, PluginCompanionRetrySchema,
  PluginHandoffDiagnosticSchema, PluginHandoffRunCompanionFailureCodeSchema,
  PluginHandoffRunCompanionResultSchema as legacyCompanionResult,
  type PluginAppsAPI as LegacyPluginAppsAPI
} from "./appHandoff";
import { companionPatternAssertionIssue, isSupportedCompanionPattern } from "./companionPattern";
import { SharedAssistantToolContributionSchema, SharedAssistantToolPermission } from "./sharedAssistantTools";
export { PluginPanelReportLimits, snapshotPanelReport } from "./reportLimits";
export * from "./appHandoff";
export * from "./sharedAssistantTools";
export * from "./chemistry3d";
export * from "./requestSchemas";
export * from "./requestCapabilities";
export { PluginRequestLimits, requestValidationCode, type PluginRequestJson, type PluginRequestJsonObject } from "./requestPayload";
export { PluginToolDefinitionSchema, type PluginToolDefinition, type PluginToolInputSchema } from "./toolSessionSchemas";
import type { PluginDepictionAPI, PluginRequestChemistryAPI, PluginRequestDocumentAPI, PluginRequestsAPI,
  PluginToolSessionsAPI } from "./requestCapabilities";
import type { PluginEmbed3DRequest, PluginEmbed3DResult, PluginMinimize3DRequest, PluginMinimize3DResult,
  PluginFlatten3DRequest, PluginFlatten3DResult, PluginHandoffGraphRequest, PluginHandoffGraphResult,
  PluginSuggestConnectionPointsRequest, PluginSuggestConnectionPointsResult } from "./chemistry3d";

// Re-export the chem-core types the SDK's own signatures reference (e.g. `getActiveDocument()` returns
// a `ChemDraftDocument`, document patch methods take a `DocumentPatch`). Surfacing them here keeps the plugin
// boundary a single package: a plugin — and a host merging only the SDK — names these without importing
// chem-core directly (see docs/plugin-architecture and the M33 boundary guard).
export type { ChemDraftDocument, DocumentObject, DocumentPatch, MoleculeBond, MoleculeBondDisplay } from "@chemdraft/chem-core";
import type { DocumentObject } from "@chemdraft/chem-core";

/**
 * 0.1.1 adds `PluginChemistryAPI.nameToStructure`; 0.1.2 adds `structureFromSmiles`; 0.1.3 adds
 * `PluginDialogsAPI.promptText`; 0.1.4 adds command-scoped `PluginDocumentAPI.applyPatch`; 0.1.5
 * adds command-scoped, host-owned `PluginImagesAPI.requestImage`; 0.1.6 adds host-owned local
 * `PluginRecognitionAPI.recognizeStructure`; 0.1.7 adds host-owned local
 * `PluginChemistryAPI.structureToName` and the `chemicalName` report section.
 * 0.1.8 adds `PluginToolsAPI` (host-managed AI command-line tools, permissions `assistant.run` and `native.execute`).
 * 0.1.9 adds `PluginAssistantAPI` (ChemDraft's tool set for an AI run, MCP tool sessions)
 * 0.1.10 adds panel input sections (prompt, actions, image), context.input and canvas overlays
 * 0.1.11 adds bounded canvas chat transcripts via `PluginOverlaysAPI.setTranscript`.
 * 0.1.12 adds bounded overlay report content, command-scoped open/focus, and optional panel links.
 * 0.1.13 adds optional live prompt disabled state to overlays.setContent.
 * 0.1.14 adds one-shot restoreDraft to overlays.setContent, without overwriting a user's draft.
 * 0.1.15 adds optional 3D chemistry: chemistry.embed3d, minimize3d, flatten3d
 * (including structured minimize3d clash/contact diagnostics and flatten3d clash refusal).
 * 0.1.16 adds optional isotope mass numbers to native document atoms.
 * 0.1.17 adds the optional MoleculeBond `stereo: "either"` field for E/Z-unspecified double bonds.
 * 0.1.18 adds command-scoped documents.insertTable with a validated native PluginTableSpec.
 * 0.1.19 bounds panel report strings, arrays, aggregate counts and UTF-8 JSON size; all report numbers are finite.
 * 0.1.19 exports the parameterised detached snapshotPanelReport walk for host overlay validation.
 * 0.1.20 adds the optional table style field autoColumnMinEm (minimum auto column width in em).
 * 0.1.21 adds chemistry.properties and session-scoped plugin assistant tools (#310).
 * 0.1.22 adds optional name-to-structure source and dictionary match provenance (#318 offline name dictionary).
 * 0.1.23 adds bondStyle 'wavy' (single-bond either stereo, #327).
 * 0.1.24 adds binary CDX import/export (#316) and optional reaction arrowObjectIds/plusObjectIds (#335); shared scheme arrows and plus signs are referenced by id, never copied.
 * 0.1.25 adds optional native bracketUsage, repeatCount and scoped crossingBondIds (#338 bracketed groups).
 * 0.1.26 adds optional request-bound document access, tool sessions, chemistry and depiction, and document-change events.
 * 0.1.27 adds optional machine-readable refusal fields, `reason` and `details`, on PluginWorkerErrorPayload,
 * PluginWorkerCapabilityError and PluginRequestError (first reason: `hydrogen_count_unrepresentable`).
 * 0.1.28 changes no plugin-facing type. It restores the 0.1.26 insert-then-edit contract for an embedder
 * that omits `onCommitted` and answers `getActiveDocument` with a promise: the host awaits that read once,
 * right after the write, and pins the command's insertion by the identity it holds there.
 * 0.1.29 adds native app handoff and manifest-declared companion pipelines, warnings, success status and host identity.
 * Selection snapshots expose atom IDs and drawn X connection points. Commands can mark connection points, request
 * handoff graphs and bond growth suggestions, and pass a graph to embed3d.
 * Companion builds support bounded coordinate retries, parameters, named XYZ and CGD inputs, candidate batches,
 * persistent workspaces, JSON output paths and an optional workspace-relative filed path from openCompanionOutput.
 * Plugins can share assistant tools and declare a Worker setup hook with scoped storage and a native app chooser.
 * 0.1.30 adds bondStyle 'dashed-second-line': a double bond with only its second line dashed, display only.
 *
 * The MINOR stays at 1 for both. For a 0.x release `isPluginApiVersionCompatible` treats the minor as
 * the compatibility boundary, so 0.2.0 would have made every plugin declaring `^0.1.0` — the NMR
 * predictor among them — refuse to install against this host, for purely additive methods. A plugin
 * declares the patch it needs (`^0.1.1` for name→structure, `^0.1.2` for 2D layout, `^0.1.3` for
 * text prompts, `^0.1.4` for direct document writes, `^0.1.5` for image acquisition, `^0.1.6` for
 * local structure recognition, `^0.1.7` for structure naming, `^0.1.8` for external tools), which this host satisfies and an
 * older one correctly does not.
 */
export const PluginApiVersion = "0.1.30" as const;

// The public manifest extends the original handoff grammar. The native host compiles the
// declarations and re-checks every request against the installed manifest before showing consent.
const legacyPipelineFields = legacyCompanionPipeline.innerType().shape;
const companionParameterName = z.string().regex(/^[a-z][a-zA-Z0-9]{0,31}$/u);
const companionInputName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/u)
  .refine(name => !/^(?:con|prn|aux|nul|(?:com|lpt)[1-9])$/iu.test(name));
const companionParameterValue = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.+,=-]{0,63}$/u)
  .refine(value => !value.includes(".."));
// One grammar for the SDK and the native host (see companionPattern.ts); RegExp stays as a backstop.
const companionParameterPattern = z.string().max(400).refine(pattern => {
  if (!pattern.startsWith("^") || !/(?<!\\)(?:\\\\)*\$$/u.test(pattern) ||
      !isSupportedCompanionPattern(pattern)) return false;
  try {
    new RegExp(pattern, "u");
    return true;
  } catch {
    return false;
  }
}, pattern => ({ message: companionPatternAssertionIssue(pattern) ?? "Use an anchored companion parameter pattern of up to 200 characters in the supported grammar: " +
  "literals, escaped punctuation, '.', classes, groups, alternation and quantifiers, without lookaround, " +
  "backreferences, named groups, inline flags or class escapes such as \\d." }));

export const PluginCompanionParameterSchema = z.object({
  name: companionParameterName,
  label: z.string().min(1).max(120).refine(label => boundedHandoffText(label, 60, false) === label),
  pattern: companionParameterPattern,
  maxLength: z.number().int().min(1).max(64)
}).strict();

const namedCompanionExtension = z.enum(["xyz", "cgd"]);
const namedCompanionInput = z.object({ name: companionInputName, extension: namedCompanionExtension }).strict();
const namesUnique = (names: string[]) => new Set(names.map(name => name.toLowerCase())).size === names.length;

export const PluginCompanionStepSchema = legacyCompanionStep.extend({
  inputs: z.array(namedCompanionInput).min(1).max(PluginAppHandoffLimits.namedInputCount)
    .refine(inputs => namesUnique(inputs.map(input => input.name)), "Companion input names must be unique, ignoring case.").optional()
}).refine(step => step.input === undefined || step.inputs === undefined, "Declare single or named companion inputs.");

export const PluginCompanionPipelineSchema = legacyCompanionPipeline.innerType().extend({
  steps: z.array(PluginCompanionStepSchema).min(1),
  combinations: legacyPipelineFields.combinations.default({}),
  parameters: z.array(PluginCompanionParameterSchema).max(8).optional()
}).superRefine((pipeline, ctx) => {
  const { parameters = [], combinations, steps } = pipeline;
  const names = new Set(parameters.map(parameter => parameter.name));
  if (names.size !== parameters.length) {
    ctx.addIssue({ code: "custom", path: ["parameters"], message: "Duplicate companion parameter name." });
  }
  if (!names.size && !Object.keys(combinations).length) {
    ctx.addIssue({ code: "custom", path: ["combinations"], message: "A companion pipeline requires combinations, parameters, or both." });
  }
  const namedInputs = steps.find(step => step.inputs)?.inputs;
  const legacyInput = steps.some(step => step.input !== undefined);
  const legacySteps = steps.map(({ inputs, ...step }, stepIndex) => ({
    ...step,
    input: inputs ? { extension: "xyz" as const } : step.input,
    args: step.args.map((argument, argIndex) => {
      const placeholder = /^(?:([A-Za-z0-9_.-]+=))?\{([^{}]+)\}$/u.exec(argument);
      if (!placeholder) return argument;
      const [, prefix = "", name] = placeholder;
      const refuse = (message: string) =>
        ctx.addIssue({ code: "custom", path: ["steps", stepIndex, "args", argIndex], message });
      if (name.startsWith("param.")) {
        if (!names.has(name.slice("param.".length))) refuse("Undeclared companion parameter.");
        return prefix + "_parameter";
      }
      if (name.startsWith("inputStem.")) {
        if (!namedInputs?.some(input => input.name === name.slice("inputStem.".length))) {
          refuse("Undeclared named companion input.");
        }
        return prefix + "{inputStem}";
      }
      if (name === "inputStem" && !legacyInput && namedInputs) refuse("{inputStem} requires single input.");
      return argument;
    })
  }));
  const legacy = legacyCompanionPipeline.safeParse({
    id: pipeline.id, tool: pipeline.tool, testedVersions: pipeline.testedVersions, steps: legacySteps,
    combinations: Object.keys(combinations).length ? combinations : { parameterized: {} },
    open: pipeline.open
  });
  if (!legacy.success) {
    for (const issue of legacy.error.issues) ctx.addIssue(issue);
  }
});

export type PluginCompanionPipeline = z.infer<typeof PluginCompanionPipelineSchema>;
export type PluginCompanionStep = z.infer<typeof PluginCompanionStepSchema>;
export type PluginCompanionParameter = z.infer<typeof PluginCompanionParameterSchema>;

const legacyCompanionRequest = legacyHandoffSchemas.runCompanion.request.innerType();
const companionTextInput = legacyCompanionRequest.shape.input.unwrap();
const companionEncoder = new TextEncoder();
const namedCompanionText = companionTextInput.extend({ extension: namedCompanionExtension })
  .refine(input => input.extension !== "cgd" || !/[\u0000\uD800-\uDFFF]/u.test(input.text), {
    path: ["text"], message: "CGD input must be UTF-8 text without NUL."
  });
const namedCompanionInputs = z.record(companionInputName, namedCompanionText).superRefine((inputs, ctx) => {
  const names = Object.keys(inputs);
  if (names.length < 1 || names.length > PluginAppHandoffLimits.namedInputCount || !namesUnique(names)) {
    ctx.addIssue({ code: "custom", message: "Supply one to 32 unique named companion inputs." });
  }
  if (Object.values(inputs).reduce((sum, input) => sum + companionEncoder.encode(input.text).length, 0) >
      PluginAppHandoffLimits.namedInputBytes) {
    ctx.addIssue({ code: "custom", message: "Named inputs exceed 4 MiB in total." });
  }
});
const candidateFields = {
  input: companionTextInput.optional(),
  inputs: namedCompanionInputs.optional(),
  parameters: z.record(companionParameterName, companionParameterValue).refine(values => Object.keys(values).length <= 8).optional()
};
export const PluginCompanionCandidateSchema = z.object(candidateFields).strict()
  .refine(value => value.input === undefined || value.inputs === undefined, "Supply single or named companion inputs.");

const candidateIndex = z.number().int().min(0).max(5);

export const PluginHandoffRunCompanionRequestSchema = legacyCompanionRequest.extend({
  ...candidateFields,
  combination: legacyCompanionRequest.shape.combination.optional(),
  candidates: z.array(PluginCompanionCandidateSchema).min(1).max(6).optional(),
  retry: PluginCompanionRetrySchema.optional()
}).superRefine((request, ctx) => {
  if (request.candidates && (request.openOutput === true ||
      [request.parameters, request.inputs, request.input, request.retry].some(value => value !== undefined))) {
    ctx.addIssue({ code: "custom", path: ["candidates"], message: "Candidates replace top-level build inputs, retry, and automatic opening." });
  }
  if (request.input !== undefined && request.inputs !== undefined) {
    ctx.addIssue({ code: "custom", path: ["inputs"], message: "Supply single or named companion inputs." });
  }
  if (request.retry !== undefined && request.input === undefined) {
    ctx.addIssue({ code: "custom", path: ["retry"], message: "A companion retry requires an input." });
  }
});

const candidateSteps = z.array(z.object({
  id: legacyCompanionStep.shape.id, json: PluginHandoffDiagnosticSchema.shape.json.unwrap()
}).strict());
const candidateResultFields = { index: candidateIndex, steps: candidateSteps };
const candidateResults = z.array(z.discriminatedUnion("status", [
  z.object({ ...candidateResultFields, status: z.literal("done") }).strict(),
  z.object({
    ...candidateResultFields, status: z.literal("failed"), code: PluginHandoffRunCompanionFailureCodeSchema,
    message: z.string().min(1), diagnostic: PluginHandoffDiagnosticSchema.optional()
  }).strict()
])).min(1).max(6).refine(results => results.every((result, index) => result.index === index));

export const PluginHandoffRunCompanionResultSchema = z.union([
  z.object({ status: z.literal("done"), candidates: candidateResults }).strict(),
  legacyCompanionResult
]);

export const PluginHandoffOpenCompanionOutputRequestSchema = z.object({
  candidate: candidateIndex,
  /** Include the verified workspace-relative path when the output opens. */
  includeFiled: z.boolean().optional()
}).strict();
const workspaceRelativePath = z.string().refine(path => path.split("/").every(part =>
  part.length > 0 && part !== "." && part !== ".." && !/[<>:"\\|?\x00-\x1f\x7f-\x9f*]/u.test(part)
));
export const PluginHandoffOpenCompanionOutputResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("opened"), filed: workspaceRelativePath.optional() }).strict(),
  z.object({ status: z.literal("failed"), code: z.literal("launch-failed"), message: z.string().min(1) }).strict()
]);

export type PluginCompanionCandidate = z.infer<typeof PluginCompanionCandidateSchema>;
export type PluginHandoffCompanionBuildRequest = z.infer<typeof PluginHandoffRunCompanionRequestSchema>;
export type PluginHandoffRunCompanionResult = z.infer<typeof PluginHandoffRunCompanionResultSchema>;
export type PluginHandoffOpenCompanionOutputRequest = z.infer<typeof PluginHandoffOpenCompanionOutputRequestSchema>;
export type PluginHandoffOpenCompanionOutputResult = z.infer<typeof PluginHandoffOpenCompanionOutputResultSchema>;

export interface PluginCompanionAppsAPI extends Omit<LegacyPluginAppsAPI, "runCompanion"> {
  runCompanion(request: PluginHandoffCompanionBuildRequest & { candidates?: undefined }):
    Promise<z.infer<typeof legacyCompanionResult>>;
  runCompanion(request: PluginHandoffCompanionBuildRequest): Promise<PluginHandoffRunCompanionResult>;
  openCompanionOutput?(request: PluginHandoffOpenCompanionOutputRequest): Promise<PluginHandoffOpenCompanionOutputResult>;
}

export type PluginAppsAPI = PluginCompanionAppsAPI;

export const PluginAppHandoffSchemas = {
  ...legacyHandoffSchemas,
  runCompanion: { request: PluginHandoffRunCompanionRequestSchema, result: PluginHandoffRunCompanionResultSchema },
  openCompanionOutput: {
    request: PluginHandoffOpenCompanionOutputRequestSchema, result: PluginHandoffOpenCompanionOutputResultSchema
  }
} as const;

export const pluginPermissions = [
  "document.read",
  "document.write",
  "document.proposePatch",
  "selection.read",
  "selection.write",
  "analysis.write",
  "ui.panel",
  "ui.canvas",
  "ui.toolbar",
  "ui.menu",
  "chemistry.compute",
  "clipboard.read",
  "clipboard.write",
  "image.read",
  "ml.inference",
  "model.load",
  "model.download",
  "filesystem.read",
  "filesystem.write",
  "network.fetch",
  "native.execute",
  "assistant.run",
  SharedAssistantToolPermission,
  "apps.handoff",
  "plugin.storage"
] as const;

export const dangerousPluginPermissions = [
  "filesystem.write",
  "network.fetch",
  "native.execute",
  "model.load",
  "model.download",
  "clipboard.read",
  "document.write",
  "image.read",
  "assistant.run",
  SharedAssistantToolPermission,
  "apps.handoff"
] as const satisfies readonly PluginPermission[];

export const PluginPermissionSchema = z.enum(pluginPermissions);

export type PluginPermission = (typeof pluginPermissions)[number];
export type PermissionName = PluginPermission;

const IdSchema = z.string().min(1);
const PluginManifestIdSchema = IdSchema.refine((id) => !id.endsWith("."), {
  message: 'Plugin id must not end with "."'
});
const NonEmptyStringSchema = z.string().min(1);
const PermissionListSchema = z.array(PluginPermissionSchema);
const OptionalPermissionListSchema = z.array(PluginPermissionSchema).default([]);

function namespacedContributionIdSchema(namespace: "plugin" | "menu" | "panel" | "analyzer" | "overlay", label: string) {
  return IdSchema.regex(
    new RegExp(`^${namespace}\\.[A-Za-z0-9][A-Za-z0-9_-]*(?:\\.[A-Za-z0-9][A-Za-z0-9_-]*)+$`),
    `${label} ids must use the form "${namespace}.<pluginName>.<name>".`
  );
}

/** Command ids occupy the shared application registry, so plugin commands must never use a core id. */
export const PluginCommandIdSchema = namespacedContributionIdSchema("plugin", "Plugin command");
export const PluginMenuIdSchema = namespacedContributionIdSchema("menu", "Plugin menu");
export const PluginPanelIdSchema = namespacedContributionIdSchema("panel", "Plugin panel");
export const PluginAnalyzerIdSchema = namespacedContributionIdSchema("analyzer", "Plugin analyzer");

// M39 extracted the already-packaged NMR plugin while its analyzer id still used the older
// `plugin.*` prefix. Accept that legacy wire shape only at this field boundary and immediately
// canonicalize it; every parsed manifest and all newly authored output still use `analyzer.*`.
const CompatiblePluginAnalyzerIdSchema = z.preprocess((candidate) => {
  const legacy = PluginCommandIdSchema.safeParse(candidate);
  return legacy.success ? `analyzer.${legacy.data.slice("plugin.".length)}` : candidate;
}, PluginAnalyzerIdSchema);

export const PluginCommandContributionSchema = z
  .object({
    id: PluginCommandIdSchema,
    title: NonEmptyStringSchema,
    category: z.string().optional(),
    description: z.string().optional(),
    requiredPermissions: OptionalPermissionListSchema,
    defaultShortcut: z.string().optional(),
    enabled: z.boolean().default(true)
  })
  .strict();

export const PluginMenuContributionSchema = z
  .object({
    id: PluginMenuIdSchema,
    title: NonEmptyStringSchema,
    commandId: PluginCommandIdSchema,
    location: z.enum(["file", "edit", "view", "structure", "tools", "analyze", "plugins"]).default("plugins"),
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

export const PluginToolbarContributionSchema = z
  .object({
    id: IdSchema,
    commandId: PluginCommandIdSchema,
    title: NonEmptyStringSchema.optional(),
    group: z.string().optional(),
    order: z.number().finite().optional(),
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

/** Base64 data-URI icons keep plugin toolbars UI-framework-free and avoid file access. */
const IconDataUriSchema = z
  .string()
  .regex(/^data:image\/(png|svg\+xml);base64,/, "Toolset icons must be base64 png or svg+xml data URIs.")
  .max(64_000);

export const PluginToolsetItemSchema = z
  .object({
    commandId: PluginCommandIdSchema,
    title: NonEmptyStringSchema.optional(),
    iconDataUri: IconDataUriSchema.optional(),
    shortcutDisplay: z.string().optional()
  })
  .strict();

export const PluginToolsetGroupSchema = z
  .object({
    id: IdSchema.optional(),
    title: NonEmptyStringSchema.optional(),
    items: z.array(PluginToolsetItemSchema).min(1)
  })
  .strict();

export const PluginToolsetContributionSchema = z
  .object({
    id: IdSchema.regex(/^plugin\.[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Plugin toolset ids must be namespaced under "plugin.".'),
    title: NonEmptyStringSchema,
    defaultVisible: z.boolean().default(false),
    groups: z.array(PluginToolsetGroupSchema).min(1),
    preferredWindowSize: z
      .object({
        width: z.number().positive(),
        height: z.number().positive()
      })
      .strict()
      .optional(),
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

export const PluginPanelContributionSchema = z
  .object({
    id: PluginPanelIdSchema,
    title: NonEmptyStringSchema,
    preferredWindowSize: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).strict().optional(),
    commandId: PluginCommandIdSchema.optional(),
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

export const PluginTemplateContributionSchema = z
  .object({
    id: IdSchema,
    title: NonEmptyStringSchema,
    category: z.string().optional(),
    commandId: PluginCommandIdSchema.optional(),
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

export const PluginFormatContributionSchema = z
  .object({
    id: IdSchema,
    title: NonEmptyStringSchema,
    fileExtensions: z.array(z.string().min(1)).default([]),
    commandId: PluginCommandIdSchema,
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

export const PluginAnalyzerContributionSchema = z
  .object({
    id: CompatiblePluginAnalyzerIdSchema,
    title: NonEmptyStringSchema,
    commandId: PluginCommandIdSchema,
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

export const PluginTransformerContributionSchema = z
  .object({
    id: IdSchema,
    title: NonEmptyStringSchema,
    commandId: PluginCommandIdSchema,
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

export const PluginRecognizerContributionSchema = z
  .object({
    id: IdSchema,
    title: NonEmptyStringSchema,
    input: z.enum(["selected-image", "pasted-image", "image-file"]).default("selected-image"),
    commandId: PluginCommandIdSchema,
    requiredPermissions: OptionalPermissionListSchema
  })
  .strict();

const ReportStringSchema = z.string().max(PluginPanelReportLimits.stringLength);
const ReportNonEmptyStringSchema = ReportStringSchema.min(1);

/** Stable ids for sections and their nested controls, unique within a report. */
export const PluginPanelControlIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);

export const PluginPanelPromptSectionSchema = z.object({
  kind: z.literal("prompt"),
  id: PluginPanelControlIdSchema,
  title: ReportNonEmptyStringSchema.optional(),
  commandId: PluginCommandIdSchema,
  label: ReportStringSchema.optional(),
  placeholder: ReportStringSchema.optional(),
  submitLabel: ReportNonEmptyStringSchema.default("Send"),
  maxLength: z.number().finite().int().min(1).max(20000).default(4000),
  rows: z.number().finite().int().min(1).max(12).default(3),
  disabled: z.boolean().default(false),
  hint: ReportStringSchema.optional(),
  select: z.object({
    id: PluginPanelControlIdSchema,
    label: ReportNonEmptyStringSchema,
    value: ReportStringSchema.max(100),
    options: z.array(z.object({ value: ReportStringSchema.max(100), label: ReportNonEmptyStringSchema }).strict()).min(1).max(20),
    commandId: PluginCommandIdSchema.optional()
  }).strict().optional()
}).strict();

export const PluginCanvasOverlayIdSchema = namespacedContributionIdSchema("overlay", "Plugin overlay");

/** Icons are self-contained base64 image data, never network or filesystem references. */
const CanvasOverlayIconSchema = z.string().max(64_000).regex(
  /^data:image\/(?:png|svg\+xml);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$(?![\s\S])/
).refine(value => value.length > value.indexOf(",") + 1, "Overlay icons must contain base64 image data.");

export const PluginCanvasOverlayContributionSchema = z.object({
  id: PluginCanvasOverlayIdSchema,
  title: z.string().min(1).max(80),
  icon: CanvasOverlayIconSchema,
  commandId: PluginCommandIdSchema,
  prompt: PluginPanelPromptSectionSchema,
  /** Hide the panel shortcut even when this plugin contributes a panel. Defaults to showing it. */
  showPanelLink: z.boolean().optional(),
  defaultCorner: z.enum(["bottom-right", "bottom-left", "top-right", "top-left"]).default("bottom-right"),
  requiredPermissions: OptionalPermissionListSchema
}).strict();

export const PluginOverlayStatusRequestSchema = z.object({
  overlayId: PluginCanvasOverlayIdSchema,
  text: z.string().max(120)
}).strict();

export const PluginOverlayTranscriptEntrySchema = z.object({
  role: z.enum(["user", "assistant", "tool", "notice", "error"]),
  text: z.string().max(4000)
}).strict();
export type PluginOverlayTranscriptEntry = z.infer<typeof PluginOverlayTranscriptEntrySchema>;
export const PluginOverlayTranscriptRequestSchema = z.object({
  overlayId: PluginOverlayStatusRequestSchema.shape.overlayId,
  entries: z.array(PluginOverlayTranscriptEntrySchema).max(50).refine(
    entries => new TextEncoder().encode(JSON.stringify(entries)).byteLength <= 64 * 1024,
    "Overlay transcript must be at most 64 KiB of UTF-8 JSON."
  )
}).strict();

export interface PluginOverlaysAPI {
  /** Set the status of an owned overlay; an empty string clears it. Requires ui.canvas. */
  setStatus(request: z.infer<typeof PluginOverlayStatusRequestSchema>): Promise<void>;
  /** Replace an owned overlay's transcript; an empty list clears it. Requires ui.canvas. */
  setTranscript(request: z.infer<typeof PluginOverlayTranscriptRequestSchema>): Promise<void>;
  /** Replace content above the transcript; [] clears it. Requires ui.canvas and owned commands.
   * prompt.restoreDraft restores once into an empty draft only, within the declared maxLength; never sends. */
  setContent(request: z.input<typeof PluginOverlayContentRequestSchema>): Promise<void>;
  /** Expand during an owned command. Only focus:true may move keyboard focus to the prompt. */
  open(request: z.infer<typeof PluginOverlayOpenRequestSchema>): Promise<void>;
}

export const PluginOverlayOpenRequestSchema = z.object({
  overlayId: PluginCanvasOverlayIdSchema,
  focus: z.boolean().optional()
}).strict();

export const PluginContributionsSchema = z
  .object({
    commands: z.array(PluginCommandContributionSchema).default([]),
    menus: z.array(PluginMenuContributionSchema).default([]),
    panels: z.array(PluginPanelContributionSchema).default([]),
    canvasOverlays: z.array(PluginCanvasOverlayContributionSchema).max(1).optional(),
    toolbarButtons: z.array(PluginToolbarContributionSchema).default([]),
    toolsets: z.array(PluginToolsetContributionSchema).default([]),
    inspectors: z.array(PluginPanelContributionSchema).default([]),
    templates: z.array(PluginTemplateContributionSchema).default([]),
    importers: z.array(PluginFormatContributionSchema).default([]),
    exporters: z.array(PluginFormatContributionSchema).default([]),
    analyzers: z.array(PluginAnalyzerContributionSchema).default([]),
    transformers: z.array(PluginTransformerContributionSchema).default([]),
    recognizers: z.array(PluginRecognizerContributionSchema).default([]),
    assistantTools: z.array(SharedAssistantToolContributionSchema).max(8).optional()
  })
  .strict()
  .default({});

export const PluginManifestSchema = z
  .object({
    id: PluginManifestIdSchema,
    name: NonEmptyStringSchema,
    version: NonEmptyStringSchema,
    apiVersion: NonEmptyStringSchema,
    entry: NonEmptyStringSchema,
    permissions: PermissionListSchema,
    description: z.string().optional(),
    author: z.string().optional(),
    license: z.string().optional(),
    setup: z.literal(true).optional(),
    companions: z.array(PluginCompanionPipelineSchema).optional(),
    contributes: PluginContributionsSchema
  })
  .strict()
  .superRefine((manifest, ctx) => {
    addDuplicateIssue(manifest.permissions, ["permissions"], "permission", ctx);

    const declaredPermissions = new Set(manifest.permissions);
    if (manifest.contributes.canvasOverlays?.length && !declaredPermissions.has("ui.canvas")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["permissions"], message: "Canvas overlays require ui.canvas." });
    }
    if (declaredPermissions.has("assistant.run") && !declaredPermissions.has("native.execute")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["permissions"],
        message: `Plugin "${manifest.id}" declares "assistant.run" without "native.execute". External tools spawn processes; declare both permissions.`
      });
    }
    if (manifest.contributes.assistantTools !== undefined && !declaredPermissions.has(SharedAssistantToolPermission)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["permissions"],
        message: `Shared assistant tools require ${SharedAssistantToolPermission}.`
      });
    }
    if (declaredPermissions.has("apps.handoff") && !declaredPermissions.has("native.execute")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["permissions"],
        message: `Plugin "${manifest.id}" declares "apps.handoff" without "native.execute". App handoff can start processes. Declare both permissions.`
      });
    }
    if (manifest.companions?.length) {
      if (!declaredPermissions.has("apps.handoff")) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["companions"], message: "Companion pipelines require apps.handoff." });
      }
      addDuplicateIssue(manifest.companions.map(pipeline => pipeline.id), ["companions"], "companion pipeline id", ctx);
    }
    for (const { path, permissions } of collectContributionPermissions(manifest.contributes)) {
      for (const permission of permissions) {
        if (!declaredPermissions.has(permission)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path,
            message: `Contribution requires undeclared permission "${permission}".`
          });
        }
      }
    }

    addDuplicateIssue(
      manifest.contributes.commands.map((command) => command.id),
      ["contributes", "commands"],
      "command id",
      ctx
    );

    addDuplicateIssue(
      manifest.contributes.toolsets.map((toolset) => toolset.id),
      ["contributes", "toolsets"],
      "toolset id",
      ctx
    );

    addDuplicateIssue(
      manifest.contributes.menus.map((menu) => menu.id),
      ["contributes", "menus"],
      "menu id",
      ctx
    );

    addDuplicateIssue(
      manifest.contributes.panels.map((panel) => panel.id),
      ["contributes", "panels"],
      "panel id",
      ctx
    );

    addDuplicateIssue(
      manifest.contributes.analyzers.map((analyzer) => analyzer.id),
      ["contributes", "analyzers"],
      "analyzer id",
      ctx
    );

    // Toolbar buttons never own behavior: every toolset item must invoke a command this
    // same plugin contributes, so permissions and provenance stay attached to the command.
    const contributedCommandIds = new Set(manifest.contributes.commands.map((command) => command.id));
    manifest.contributes.canvasOverlays?.forEach((overlay, index) => {
      for (const commandId of [overlay.commandId, overlay.prompt.commandId, overlay.prompt.select?.commandId]) {
        if (commandId !== undefined && !contributedCommandIds.has(commandId)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["contributes", "canvasOverlays", index],
            message: `Overlay references command "${commandId}" that this plugin does not contribute.` });
        }
      }
      if (overlay.prompt.select?.id === overlay.prompt.id) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["contributes", "canvasOverlays", index, "prompt", "select", "id"],
          message: "Overlay prompt and select control ids must be unique." });
      }
    });
    manifest.contributes.toolsets.forEach((toolset, toolsetIndex) => {
      toolset.groups.forEach((group, groupIndex) => {
        group.items.forEach((item, itemIndex) => {
          if (!contributedCommandIds.has(item.commandId)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["contributes", "toolsets", toolsetIndex, "groups", groupIndex, "items", itemIndex, "commandId"],
              message: `Toolset item references command "${item.commandId}" that this plugin does not contribute.`
            });
          }
        });
      });
    });
  });

export type PluginPanelPayload = null | boolean | number | string | PluginPanelPayload[] | { [key: string]: PluginPanelPayload };

/** Check before serialization: JSON.stringify alone silently drops unsupported values and invokes
 * getters/toJSON. Bound traversal as well as the serialized size, including for cyclic inputs. */
function isPanelPayload(value: unknown, maxCharacters = 4000, maxNodes = 4000, allowPrototypeKeys = false): value is PluginPanelPayload {
  const ancestors = new Set<object>();
  const stack: { value: unknown; exit?: boolean }[] = [{ value }];
  let visited = 0;
  while (stack.length) {
    const frame = stack.pop()!;
    if (frame.exit) { ancestors.delete(frame.value as object); continue; }
    if (++visited > maxNodes) return false;
    const entry = frame.value;
    if (entry === null || typeof entry === "string" || typeof entry === "boolean") continue;
    if (typeof entry === "number") { if (!Number.isFinite(entry)) return false; continue; }
    if (typeof entry !== "object" || ancestors.has(entry)) return false;
    const array = Array.isArray(entry);
    if (array && Object.getPrototypeOf(entry) !== Array.prototype) return false;
    if (!array && Object.getPrototypeOf(entry) !== Object.prototype && Object.getPrototypeOf(entry) !== null) return false;
    const keys = Reflect.ownKeys(entry);
    if (array && keys.length !== entry.length + 1) return false; // sparse arrays or extra properties
    ancestors.add(entry);
    stack.push({ value: entry, exit: true });
    for (const key of keys) {
      if (array && key === "length") continue;
      if (typeof key !== "string" || (!allowPrototypeKeys && PROTOTYPE_POLLUTION_KEYS.has(key))) return false;
      if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= entry.length)) return false;
      const descriptor = Object.getOwnPropertyDescriptor(entry, key)!;
      if (!("value" in descriptor) || !descriptor.enumerable) return false;
      stack.push({ value: descriptor.value });
    }
    if (stack.length > maxNodes * 2) return false;
  }
  try { return JSON.stringify(value).length <= maxCharacters; } catch { return false; }
}

export const PluginPanelPayloadSchema = z.custom<PluginPanelPayload>(isPanelPayload,
  "Panel payload must be JSON-serializable, at most 4000 characters, and contain no prototype-polluting keys.");



export const PluginCommandInputSchema = z.object({
  source: z.enum(["panel", "overlay"]),
  panelId: PluginPanelIdSchema.optional(),
  overlayId: namespacedContributionIdSchema("overlay", "Plugin overlay").optional(),
  sectionId: PluginPanelControlIdSchema,
  control: z.enum(["prompt", "select", "button"]),
  controlId: PluginPanelControlIdSchema.optional(),
  text: z.string().max(20000).optional(),
  selected: z.string().max(100).optional(),
  payload: PluginPanelPayloadSchema.optional()
}).strict().superRefine((input, ctx) => {
  const id = input.source === "panel" ? "panelId" : "overlayId";
  const otherId = input.source === "panel" ? "overlayId" : "panelId";
  if (!input[id]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [id], message: `${id} is required for ${input.source} input.` });
  if (input[otherId] !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [otherId], message: `${otherId} does not match input source.` });
});
export type PluginCommandInput = z.infer<typeof PluginCommandInputSchema>;

/** Declarative panel content: plugins describe results as data (never framework
 *  components), and the host renders them with core UI. Static spectra travel as SVG
 *  strings rendered in an <img> context so scripts can never execute. The `linkedFigure`
 *  section is richer: the plugin ships only *data* (peaks + chemistry-agnostic point/line
 *  geometry) and the trusted core renders an interactive, zoomable figure with hover
 *  cross-highlighting — no plugin-supplied script or components (ADR-0015). */
export const PluginPanelSectionSchema = z.discriminatedUnion("kind", [
  PluginPanelPromptSectionSchema,
  z.object({
    kind: z.literal("actions"),
    id: PluginPanelControlIdSchema,
    title: ReportNonEmptyStringSchema.optional(),
    buttons: z.array(z.object({
      id: PluginPanelControlIdSchema,
      label: ReportNonEmptyStringSchema,
      commandId: PluginCommandIdSchema,
      payload: PluginPanelPayloadSchema.optional(),
      disabled: z.boolean().default(false),
      tone: z.enum(["default", "primary", "danger"]).default("default")
    }).strict()).min(1).max(8)
  }).strict(),
  z.object({
    kind: z.literal("image"),
    title: ReportNonEmptyStringSchema.optional(),
    dataUri: z.string().max(PluginPanelReportLimits.imageLength).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$(?![\s\S])/)
      .refine(uri => (uri.length - uri.indexOf(",") - 1) % 4 === 0, "Image data must contain complete base64 groups."),
    alt: ReportStringSchema,
    caption: ReportStringSchema.optional(),
    maxWidthPx: z.number().finite().int().positive().optional()
  }).strict(),
  z
    .object({
      kind: z.literal("text"),
      title: ReportNonEmptyStringSchema.optional(),
      body: ReportStringSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("keyValue"),
      title: ReportNonEmptyStringSchema.optional(),
      rows: z.array(z.object({ label: ReportStringSchema, value: ReportStringSchema }).strict()).max(PluginPanelReportLimits.keyValueRows)
    })
    .strict(),
  z
    .object({
      kind: z.literal("table"),
      title: ReportNonEmptyStringSchema.optional(),
      columns: z.array(ReportStringSchema).max(PluginPanelReportLimits.tableColumns),
      rows: z.array(z.array(ReportStringSchema).max(PluginPanelReportLimits.tableColumns)).max(PluginPanelReportLimits.tableRows)
    })
    .strict(),
  z
    .object({
      kind: z.literal("svg"),
      title: ReportNonEmptyStringSchema.optional(),
      svg: z.string().max(PluginPanelReportLimits.svgLength),
      caption: ReportStringSchema.optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal("chemicalName"),
      title: ReportNonEmptyStringSchema.optional(),
      label: ReportNonEmptyStringSchema,
      name: ReportNonEmptyStringSchema,
      kindLabel: ReportNonEmptyStringSchema,
      warnings: z.array(
        z
          .object({
            code: z.enum(["stereoLimitedEvidence", "abbreviationExpanded"]),
            message: ReportNonEmptyStringSchema
          })
          .strict()
      ).max(PluginPanelReportLimits.warnings)
    })
    .strict(),
  // Core-owned interactive figure (ADR-0015). Plugins supply serializable data only; the desktop
  // renders a zoomable spectrum linked to an annotated structure with hover cross-highlighting.
  // Geometry is chemistry-agnostic (points, lines, labels) so the section stays domain-neutral.
  z
    .object({
      kind: z.literal("linkedFigure"),
      title: ReportNonEmptyStringSchema.optional(),
      caption: ReportStringSchema.optional(),
      spectrum: z
        .object({
          /** Free-form axis label token, e.g. "1H" or "13C". Rendered, not interpreted. */
          nucleus: ReportStringSchema,
          /** Suggested ppm range. The renderer expands it when a supplied peak falls outside. */
          domain: z.object({ min: z.number().finite(), max: z.number().finite() }).strict(),
          /** NMR convention plots high→low left→right; default true. */
          reversed: z.boolean().optional(),
          /** Solvent context of the reference data (e.g. "CDCl₃ (predominant reference solvent)"). */
          solvent: ReportStringSchema.min(1).max(120).optional(),
          /** Provider-owned comparison capability and labels. This may be present with zero
           * currently applicable alternative values; per-peak `alternativePpm` is the availability
           * source of truth, allowing the renderer to explain a primary-only result. */
          comparison: z
            .object({
              primaryLabel: ReportNonEmptyStringSchema,
              alternativeLabel: ReportNonEmptyStringSchema,
              /** Short visual suffix for the alternative value, e.g. "ᵢ". */
              alternativeMarker: ReportStringSchema.min(1).max(8).optional()
            })
            .strict()
            .optional(),
          peaks: z
            .array(
              z
                .object({
                  id: ReportNonEmptyStringSchema,
                  ppm: z.number().finite(),
                  /** Relative stick height (e.g. equivalent-nuclei count); >= 0. */
                  intensity: z.number().finite().min(0),
                  label: ReportStringSchema.optional(),
                  /** Structure atom `index` values this peak is assigned to (for cross-highlight). */
                  atomIndices: z.array(z.number().finite().int().min(0)).max(PluginPanelReportLimits.atomIndicesPerPeak),
                  /** True when the shift is a coarse rule estimate, not a reference-DB match. */
                  estimated: z.boolean().optional(),
                  /** Plugin-supplied confidence tier; low peaks draw muted. */
                  confidence: z.enum(["high", "medium", "low"]).optional(),
                  /** Optional alternative estimate for the same peak. A renderer may show it beside
                   * the primary value; the producing plugin owns its method and eligibility policy. */
                  alternativePpm: z.number().finite().optional(),
                  /** First-order couplings (Hz + equivalent-partner count) for drawing split peaks. */
                  couplings: z
                    .array(z.object({ jHz: z.number().finite(), partnerCount: z.number().finite().int().min(0) }).strict())
                    .max(PluginPanelReportLimits.couplingsPerPeak)
                    .optional()
                })
                .strict()
            )
            .max(PluginPanelReportLimits.peaks)
        })
        .strict(),
      /** Optional 2D depiction. Omitted when the backend has no molecule geometry (e.g. a fixture). */
      structure: z
        .object({
          atoms: z
            .array(
              z
                .object({
                  index: z.number().finite().int().min(0),
                  x: z.number().finite(),
                  y: z.number().finite(),
                  element: ReportStringSchema
                })
                .strict()
            )
            .max(PluginPanelReportLimits.atoms),
          bonds: z
            .array(
              z
                .object({
                  from: z.number().finite().int().min(0),
                  to: z.number().finite().int().min(0),
                  order: z.number().finite().int().min(1).max(3)
                })
                .strict()
            )
            .max(PluginPanelReportLimits.bonds)
        })
        .strict()
        .optional()
    })
    .strict()
]);

const PanelReportObjectSchema = z
  .object({
    title: ReportNonEmptyStringSchema,
    sections: z.array(PluginPanelSectionSchema).max(PluginPanelReportLimits.sections),
    /**
     * Optional reference to the document object this report was computed from, with the selection
     * fingerprint at computation time. Desktop chrome compares it against the live document to flag a
     * stale report (the structure changed since it was computed). See createStructureSourceFingerprint.
     */
    source: z
      .object({
        objectId: ReportNonEmptyStringSchema,
        sourceFingerprint: ReportNonEmptyStringSchema
      })
      .optional(),
    /**
     * The command the host's "Run again" should re-invoke for this report. Lets a report re-run the
     * exact variant that produced it (e.g. the ¹H command for a ¹H report) instead of the panel
     * contribution's single default command. When absent, chrome falls back to the panel's commandId.
     */
    rerunCommandId: ReportNonEmptyStringSchema.optional()
  })
  .strict()
  .superRefine((report, ctx) => {
    // Defaults (for example on prompt/actions sections) also count toward the rendered report.
    const sizeIssue = panelReportLimitIssue(report);
    if (sizeIssue) { ctx.addIssue({ code: z.ZodIssueCode.custom, ...sizeIssue }); return; }
    validatePanelControlIds(report.sections, ctx);
    let invalidIndex = false;
    report.sections.forEach((section, sectionIndex) => {
      if (section.kind !== "linkedFigure" || !section.structure) return;
      const seen = new Set<number>();
      const checkIndex = (index: number, path: (string | number)[]) => {
        if (!seen.has(index) && !invalidIndex) {
          invalidIndex = true;
          ctx.addIssue({ code: z.ZodIssueCode.custom,
            path: ["sections", sectionIndex, ...path],
            message: `linkedFigure atom index: ${index} is missing from structure atoms` });
        }
      };
      section.structure.atoms.forEach((atom, i) => {
        if (seen.has(atom.index) && !invalidIndex) {
          invalidIndex = true;
          ctx.addIssue({ code: z.ZodIssueCode.custom,
            path: ["sections", sectionIndex, "structure", "atoms", i, "index"],
            message: `linkedFigure duplicate atom index: ${atom.index}` });
        }
        seen.add(atom.index);
      });
      section.structure.bonds.forEach((bond, i) => {
        checkIndex(bond.from, ["structure", "bonds", i, "from"]);
        checkIndex(bond.to, ["structure", "bonds", i, "to"]);
      });
      section.spectrum.peaks.forEach((peak, i) => peak.atomIndices.forEach((index, j) =>
        checkIndex(index, ["spectrum", "peaks", i, "atomIndices", j])));
    });
  });

// Only this trusted envelope reaches Zod; a failure never exposes the rejected input to a parser.
const PanelReportSnapshotSchema = z.custom<ReturnType<typeof snapshotPanelReport>>().transform((snapshot, ctx) => {
  if (!snapshot.ok) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, ...snapshot.issue, fatal: true });
    return z.NEVER;
  }
  return snapshot.data;
}).pipe(PanelReportObjectSchema);

// Zod probes an object's `then`/`catch` even before a preprocess runs. Snapshot at the public
// entry points too, so getters on the original report are never called by that type detection.
class BoundedPanelReportSchema extends z.ZodType<z.output<typeof PanelReportObjectSchema>, z.ZodTypeDef, unknown> {
  _parse(input: z.ParseInput) {
    return PanelReportSnapshotSchema._parse({ ...input, data: snapshotPanelReport(input.data) });
  }

  safeParse(data: unknown, params?: Partial<z.ParseParams>): z.SafeParseReturnType<unknown, this["_output"]> {
    return PanelReportSnapshotSchema.safeParse(snapshotPanelReport(data), params);
  }

  async safeParseAsync(data: unknown, params?: Partial<z.ParseParams>): Promise<z.SafeParseReturnType<unknown, this["_output"]>> {
    return PanelReportSnapshotSchema.safeParseAsync(snapshotPanelReport(data), params);
  }

  ["~validate"](data: unknown): ReturnType<z.ZodType<this["_output"]>["~validate"]> {
    return PanelReportSnapshotSchema["~validate"](snapshotPanelReport(data));
  }
}

export const PluginPanelReportSchema = new BoundedPanelReportSchema({});

function validatePanelControlIds(sections: PluginPanelSection[], ctx: z.RefinementCtx): void {
  const ids = new Set<string>();
  const add = (id: string, path: (string | number)[]) => {
    if (ids.has(id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: `Duplicate panel control id "${id}".` });
    ids.add(id);
  };
  sections.forEach((section, index) => {
    if (section.kind === "prompt" || section.kind === "actions") {
      add(section.id, ["sections", index, "id"]);
      if (section.kind === "prompt" && section.select) add(section.select.id, ["sections", index, "select", "id"]);
      if (section.kind === "actions") section.buttons.forEach((button, b) => add(button.id, ["sections", index, "buttons", b, "id"]));
    }
  });
}

export type PluginPanelSection = z.infer<typeof PluginPanelSectionSchema>;
export type PluginPanelReport = z.infer<typeof PluginPanelReportSchema>;

/** A deliberately small report subset, drawn by the same renderer as native panels. */
export const PluginOverlayContentSectionSchema = z.discriminatedUnion("kind", [
  PluginPanelSectionSchema.options[1], // actions
  PluginPanelSectionSchema.options[2], // image
  PluginPanelSectionSchema.options[3], // text
  PluginPanelSectionSchema.options[4]  // keyValue
]);
export const PluginOverlayContentRequestSchema = z.object({
  overlayId: PluginCanvasOverlayIdSchema,
  prompt: z.object({
    disabled: z.boolean().optional(),
    restoreDraft: z.string().max(20000).optional()
  }).strict().optional(),
  sections: z.array(PluginOverlayContentSectionSchema).max(20).refine(
    sections => new TextEncoder().encode(JSON.stringify(sections)).byteLength <= 64 * 1024,
    "Overlay content must be at most 64 KiB of UTF-8 JSON."
  )
}).strict().superRefine((request, ctx) => validatePanelControlIds(request.sections, ctx));
export type PluginOverlayContentSection = z.infer<typeof PluginOverlayContentSectionSchema>;

/** The interactive figure section (ADR-0015), extracted for composers and the core renderer. */
export type PluginLinkedFigureSection = Extract<PluginPanelSection, { kind: "linkedFigure" }>;
export type PluginLinkedFigureSpectrum = PluginLinkedFigureSection["spectrum"];
export type PluginLinkedFigurePeak = PluginLinkedFigureSpectrum["peaks"][number];
export type PluginLinkedFigureStructure = NonNullable<PluginLinkedFigureSection["structure"]>;
export type PluginLinkedFigureAtom = PluginLinkedFigureStructure["atoms"][number];
export type PluginLinkedFigureBond = PluginLinkedFigureStructure["bonds"][number];
export type PluginChemicalNameSection = Extract<PluginPanelSection, { kind: "chemicalName" }>;

export interface PluginPanelAPI {
  showReport(panelId: string, report: PluginPanelReport): Promise<void>;
}

export const RecognitionWarningSchema = z
  .object({
    code: NonEmptyStringSchema,
    message: NonEmptyStringSchema
  })
  .strict();

export const RecognitionConfidencePointSchema = z
  .object({
    id: IdSchema,
    confidence: z.number().min(0).max(1)
  })
  .strict();

export const RecognitionConfidenceTierSchema = z.enum(["high", "medium", "low", "missing"]);

export const RecognitionEngineProvenanceSchema = z
  .object({
    name: NonEmptyStringSchema,
    molscribeCommit: NonEmptyStringSchema,
    modelSha256: z.string().regex(/^[a-fA-F0-9]{64}$/, "Model SHA-256 must contain 64 hexadecimal characters.")
  })
  .strict();

/** Optional recognition-specific material shown by the host's proposal review. Keeping it on the
 * proposal means the uncertain structure and its evidence cannot become detached while queued. */
export const RecognitionProposalReviewSchema = z
  .object({
    sourceImageRef: z
      .string()
      .regex(/^data:image\/(png|jpeg|tiff|webp);base64,/, "Recognition previews must be image data URIs."),
    proposedSmiles: z.string().min(1).optional(),
    proposedMolfile: z.string().min(1),
    confidenceTier: RecognitionConfidenceTierSchema,
    engine: RecognitionEngineProvenanceSchema.optional(),
    elapsedMs: z.number().finite().nonnegative().optional()
  })
  .strict();

/** Own-property names that poison `Object.prototype` (or an object's prototype chain) when copied
 *  onto a target by ordinary assignment/merge. `JSON.parse` and `structuredClone` both produce these
 *  as real own keys, so a worker can send one across the boundary. */
const PROTOTYPE_POLLUTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Refuse a patch whose object graph carries a prototype-polluting own key.
 *
 * `DocumentPatchLikeSchema` is deliberately `passthrough()`: the patch interior is chem-core's
 * business, and plugin-api may not take a runtime dependency on chem-core (the M33 SDK boundary), so
 * it cannot re-validate the op union here. That leaves this schema as the only checkpoint between
 * untrusted worker output and a trusted `applyPatch`, so it at least refuses the one class of key
 * that is dangerous purely by virtue of being copied. Rejecting (rather than silently stripping)
 * keeps a malformed or hostile plugin loud instead of half-applied.
 */
function hasPrototypePollutionKey(value: unknown, seen: Set<object> = new Set()): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if (seen.has(value)) {
    return false; // already inspected; also stops a cyclic graph from recursing forever
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((entry) => hasPrototypePollutionKey(entry, seen));
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      return true;
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    // Read through the descriptor: a getter would otherwise run during traversal.
    if (descriptor && "value" in descriptor && hasPrototypePollutionKey(descriptor.value, seen)) {
      return true;
    }
  }
  return false;
}

const DocumentPatchLikeSchema = z
  .unknown()
  // Checked on the RAW input, before the object parse. zod writes a top-level `__proto__` with
  // ordinary assignment, which invokes the prototype setter instead of creating an own key — so by
  // the time a `.superRefine()` on the parsed output runs, the most dangerous case is invisible.
  .superRefine((raw, ctx) => {
    if (hasPrototypePollutionKey(raw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Proposed patch contains a prototype-polluting key (__proto__, constructor, or prototype)."
      });
    }
  })
  .pipe(
    z
      .object({
        op: NonEmptyStringSchema
      })
      .passthrough()
  )
  .superRefine((patch, ctx) => {
    if (patch.op !== "batch") return;
    const result = z.array(z.object({ op: NonEmptyStringSchema }).passthrough().refine(
      (entry) => entry.op !== "batch", "Nested batch patches are not allowed."
    )).min(1).max(256).safeParse(patch.patches);
    if (!result.success) {
      for (const issue of result.error.issues) ctx.addIssue({ ...issue, path: ["patches", ...issue.path] });
    }
  })
  .transform((patch) => patch as unknown as DocumentPatch);

export const ProposedDocumentPatchSchema = z
  .object({
    patch: DocumentPatchLikeSchema,
    reason: NonEmptyStringSchema,
    warnings: z.array(RecognitionWarningSchema).default([]),
    requiresUserApproval: z.literal(true).default(true),
    recognition: RecognitionProposalReviewSchema.optional()
  })
  .strict();

/**
 * The `op` of a recognition `proposedPatch` handed to a plugin WITHOUT `document.read`.
 *
 * The insertion the host builds for a recognized structure is laid out against the active document: its
 * page id, an object id derived from the document's object count, and page-centre coordinates. Handing
 * those to a plugin that was never granted `document.read` would leak the document past that gate, so
 * such a plugin receives `{ op: HostHeldRecognitionPatchOp, ref }` instead. The host keeps the real
 * patch and substitutes it when the plugin passes this value to `documents.proposePatch` during the same
 * command invocation (once). The value is opaque: pass it through unchanged. `documents.applyPatch`
 * refuses it — recognition is proposal-only.
 */
export const HostHeldRecognitionPatchOp = "hostHeldRecognition" as const;

export const RecognizedStructureResultSchema = z
  .object({
    sourceImageRef: NonEmptyStringSchema,
    proposedSmiles: z.string().optional(),
    proposedMolfile: z.string().optional(),
    confidence: z.number().min(0).max(1).nullable(),
    atomConfidence: z.array(RecognitionConfidencePointSchema).default([]),
    bondConfidence: z.array(RecognitionConfidencePointSchema).default([]),
    warnings: z.array(RecognitionWarningSchema).default([]),
    proposedPatch: ProposedDocumentPatchSchema.optional(),
    engine: RecognitionEngineProvenanceSchema.optional(),
    elapsedMs: z.number().finite().nonnegative().optional()
  })
  .strict();

export type PluginCommandContribution = z.infer<typeof PluginCommandContributionSchema>;
export type PluginMenuContribution = z.infer<typeof PluginMenuContributionSchema>;
export type PluginToolbarContribution = z.infer<typeof PluginToolbarContributionSchema>;
export type PluginToolsetItem = z.infer<typeof PluginToolsetItemSchema>;
export type PluginToolsetGroup = z.infer<typeof PluginToolsetGroupSchema>;
export type PluginToolsetContribution = z.infer<typeof PluginToolsetContributionSchema>;
export type PluginPanelContribution = z.infer<typeof PluginPanelContributionSchema>;
export type PluginTemplateContribution = z.infer<typeof PluginTemplateContributionSchema>;
export type PluginFormatContribution = z.infer<typeof PluginFormatContributionSchema>;
export type PluginAnalyzerContribution = z.infer<typeof PluginAnalyzerContributionSchema>;
export type PluginTransformerContribution = z.infer<typeof PluginTransformerContributionSchema>;
export type PluginRecognizerContribution = z.infer<typeof PluginRecognizerContributionSchema>;
export type PluginCanvasOverlayContribution = z.infer<typeof PluginCanvasOverlayContributionSchema>;
export type PluginOverlayStatusRequest = z.infer<typeof PluginOverlayStatusRequestSchema>;
export type PluginContributions = z.infer<typeof PluginContributionsSchema>;
export type PluginManifest = z.infer<typeof PluginManifestSchema>;
export type RecognitionWarning = z.infer<typeof RecognitionWarningSchema>;
export type RecognitionConfidencePoint = z.infer<typeof RecognitionConfidencePointSchema>;
export type RecognitionConfidenceTier = z.infer<typeof RecognitionConfidenceTierSchema>;
export type RecognitionEngineProvenance = z.infer<typeof RecognitionEngineProvenanceSchema>;
export type RecognitionProposalReview = z.infer<typeof RecognitionProposalReviewSchema>;
export type ProposedDocumentPatch = z.input<typeof ProposedDocumentPatchSchema>;
export type NormalizedProposedDocumentPatch = z.output<typeof ProposedDocumentPatchSchema>;
export type RecognizedStructureResult = z.infer<typeof RecognizedStructureResultSchema>;

export type ProposedPatchStatus = "pending" | "accepted" | "rejected";

export interface ProposedPatchReceipt {
  id: string;
  pluginId: string;
  status: ProposedPatchStatus;
  createdAt: string;
  resolvedAt?: string;
}

/** Receipt returned only after the host has committed a direct plugin patch. */
export const AppliedPatchReceiptSchema = z
  .object({
    applied: z.literal(true),
    objectIds: z.array(NonEmptyStringSchema)
  })
  .strict();

export type AppliedPatchReceipt = z.infer<typeof AppliedPatchReceiptSchema>;

export interface PluginStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  listKeys(): Promise<string[]>;
}

/** Native table input. Plain strings in text columns receive automatic formula subscripts;
 * decimal columns default to formula off. Tables display supplied values and never compute them. */
export type PluginTableCell = string | {
  text: string;
  spans?: Array<{ text: string; script?: "normal" | "subscript" | "superscript"; bold?: boolean; italic?: boolean }>;
  formula?: "auto" | "off";
};

/** Mirrors the shared TableSpecSchema input without importing host implementation packages. */
export interface PluginTableSpec {
  columns: Array<{
    header?: PluginTableCell;
    align?: "left" | "center" | "right" | "decimal";
    widthPx?: number;
    formula?: "auto" | "off";
  }>;
  rows: PluginTableCell[][];
  headerRows?: PluginTableCell[][];
  caption?: PluginTableCell;
  footnotes?: PluginTableCell[];
  style?: { preset?: "three-line" | "grid"; headerBold?: boolean; fontFamily?: string; fontSizePx?: number };
}

export interface PluginDocumentAPI extends PluginRequestDocumentAPI {
  getActiveDocument(): Promise<ChemDraftDocument | undefined>;
  proposePatch(proposal: ProposedDocumentPatch): Promise<ProposedPatchReceipt>;
  /** Present only with `document.write`; valid only during one of this plugin's command invocations.
   *  Inserts content or edits/removes objects selected when the command started, plus its insertions.
   *  Flat batches of 1..256 ops are atomic. Other operations must be proposed.
   *  A plugin declaring the recognition permissions may not declare `document.write` at all. */
  applyPatch?(patch: ProposedDocumentPatch): Promise<AppliedPatchReceipt>;
  /** API 0.1.18: document.write, only during this plugin's own command, like applyPatch.
   * Host validates and places a native table beside the selection or at the viewport centre.
   * One "Insert table" undo entry; the table stays selected and is editable by this invocation.
   * Invalid input rejects with validation errors identifying the offending row/cell. */
  insertTable?(spec: PluginTableSpec): Promise<AppliedPatchReceipt>;
  /** Adds one single-bonded X to each named anchor in a molecule selected at command start.
   * Requires document.write and an active command. A refused anchor leaves the drawing unchanged. */
  addConnectionPoints?(request: import("./chemistry3d").PluginAddConnectionPointsRequest): Promise<AppliedPatchReceipt>;
}

export const PluginStructureFormatSchema = z.enum(["smiles", "molfile-v2000", "molfile-v3000", "unknown"]);

/** Structure serialization a selection snapshot may carry. Mirrors the document model's structure
 *  formats; a consumer (e.g. the NMR request) rejects "unknown" before use. */
export type PluginStructureFormat = z.infer<typeof PluginStructureFormatSchema>;

export interface PluginSelectedMolecule {
  objectId: string;
  /** Drawn atom IDs as returned by handoffGraph. Empty for whole-object, bond-only, and ring selections. */
  selectedAtomIds?: readonly string[];
  /** ChemDraft document/page identity, when the provider has page context. */
  documentId?: string;
  pageId?: string;
  structureFormat: PluginStructureFormat;
  structure: string;
  /**
   * Drawn `X` markers, in atom order. Desktop snapshots provide an empty list when no markers
   * can be indexed, including when the stored structure is used as a fallback. Older providers
   * may omit this field.
   */
  connectionPoints?: readonly {
    /** The marker's 1-based atom index in the V2000 molfile. */
    atom: number;
    /** The sole neighbor's 1-based molfile index, or 0 when there is no unique attachment. */
    anchor: number;
    /** Drawn covalent order (1, 2, 3, or aromatic 1.5), or 0 if absent, unknown or dative. */
    bondOrder: number;
  }[];
  /**
   * Change detector for the source payload — NOT a canonical chemical identity or molecular hash.
   * A redraw or reserialization of an equivalent molecule may change it (safe over-invalidation).
   * Produced by {@link createStructureSourceFingerprint}.
   */
  sourceFingerprint: string;
}

export interface PluginSelectionSnapshot {
  objectIds: readonly string[];
  molecules: readonly PluginSelectedMolecule[];
}

export interface PluginSelectionAPI {
  getSelection(): Promise<PluginSelectionSnapshot>;
}

/**
 * Deterministic, synchronous, NON-cryptographic fingerprint of a selected structure's source
 * payload, used to detect when a stored analysis no longer matches the current selection. It is a
 * change detector, not a molecular identity: equivalent molecules with different serializations can
 * hash differently. FNV-1a (64-bit) over the joined identity + trimmed payload — dependency-free and
 * platform-stable (deliberately not `crypto.subtle`, which is async and absent in some worker/webview
 * contexts).
 */
export function createStructureSourceFingerprint(input: {
  documentId: string;
  pageId: string;
  objectId: string;
  structureFormat: string;
  structure: string;
}): string {
  const material = [
    input.documentId,
    input.pageId,
    input.objectId,
    input.structureFormat,
    input.structure.trim()
  ].join("\u001f");

  const OFFSET_BASIS = 0xcbf29ce484222325n;
  const PRIME = 0x100000001b3n;
  const MASK_64 = 0xffffffffffffffffn;
  let hash = OFFSET_BASIS;
  for (const byte of new TextEncoder().encode(material)) {
    hash ^= BigInt(byte);
    hash = (hash * PRIME) & MASK_64;
  }
  return hash.toString(16).padStart(16, "0");
}

/** Generic, framework- and domain-neutral derived-analysis records. The host owns id/plugin/time;
 *  the payload is opaque (`unknown`) and interpreted only by the plugin and desktop that share its
 *  `analysisType`/`schemaVersion`. No NMR (or any domain) concepts appear here. */
export const PluginAnalysisSourceSchema = z
  .object({
    documentId: NonEmptyStringSchema,
    pageId: NonEmptyStringSchema,
    objectId: NonEmptyStringSchema,
    sourceFingerprint: NonEmptyStringSchema
  })
  .strict();

export interface PluginAnalysisSource {
  documentId: string;
  pageId: string;
  objectId: string;
  /** The selection fingerprint the analysis was computed against; see createStructureSourceFingerprint. */
  sourceFingerprint: string;
}

export const PluginAnalysisProvenanceSchema = z
  .object({
    engineId: NonEmptyStringSchema,
    engineVersion: NonEmptyStringSchema.optional(),
    dataVersion: NonEmptyStringSchema.optional(),
    method: NonEmptyStringSchema
  })
  .strict();

export interface PluginAnalysisProvenance {
  engineId: string;
  engineVersion?: string;
  dataVersion?: string;
  method: string;
}

export const PluginAnalysisWarningSchema = z
  .object({
    code: NonEmptyStringSchema,
    message: NonEmptyStringSchema,
    severity: z.enum(["info", "warning", "error"]),
    details: z.record(z.string(), z.unknown()).optional()
  })
  .strict();

export interface PluginAnalysisWarning {
  code: string;
  message: string;
  severity: "info" | "warning" | "error";
  details?: Readonly<Record<string, unknown>>;
}

/** Runtime boundary for analysis writes received from worker or third-party plugin code. The
 *  domain payload intentionally remains opaque; the host validates the identity/query fields that
 *  it dereferences and rejects stray or malformed envelope data before storing it. */
export const PluginAnalysisRecordInputSchema = z
  .object({
    analysisType: NonEmptyStringSchema,
    schemaVersion: NonEmptyStringSchema,
    source: PluginAnalysisSourceSchema,
    status: z.enum(["complete", "partial", "failed"]),
    payload: z.unknown(),
    warnings: z.array(PluginAnalysisWarningSchema).optional(),
    provenance: PluginAnalysisProvenanceSchema
  })
  .strict();

export interface PluginAnalysisRecordInput<TPayload = unknown> {
  analysisType: string;
  schemaVersion: string;
  source: PluginAnalysisSource;
  status: "complete" | "partial" | "failed";
  payload: TPayload;
  warnings?: readonly PluginAnalysisWarning[];
  provenance: PluginAnalysisProvenance;
}

export function parsePluginAnalysisRecordInput<TPayload = unknown>(candidate: unknown): PluginAnalysisRecordInput<TPayload> {
  return PluginAnalysisRecordInputSchema.parse(candidate) as PluginAnalysisRecordInput<TPayload>;
}

export interface PluginAnalysisRecord<TPayload = unknown> extends PluginAnalysisRecordInput<TPayload> {
  /** Host-generated. */
  id: string;
  /** Host-stamped from the invoking plugin. */
  pluginId: string;
  /** Host-stamped from the injectable clock. */
  createdAt: string;
}

export interface PluginAnalysisQuery {
  pluginId?: string;
  analysisType?: string;
  documentId?: string;
  pageId?: string;
  objectId?: string;
}

export interface PluginAnalysisAPI {
  write<TPayload>(input: PluginAnalysisRecordInput<TPayload>): Promise<PluginAnalysisRecord<TPayload>>;
  list<TPayload = unknown>(query?: PluginAnalysisQuery): Promise<readonly PluginAnalysisRecord<TPayload>[]>;
  getLatest<TPayload = unknown>(query: PluginAnalysisQuery): Promise<PluginAnalysisRecord<TPayload> | undefined>;
}

/**
 * Chemistry the host computes on a plugin's behalf, gated by `chemistry.compute`.
 *
 * This exists so a plugin need not reimplement chemistry the application already owns. The
 * mass-fragment demo shipped its own eight-element abundance table and a first-order M/M+1/M+2
 * estimate precisely because the SDK boundary (ADR-0028 §1) stops a plugin reaching the core's
 * engines — and the result was a second, worse, unsourced implementation of something the host does
 * properly. Asking the host is the way out that leaves the boundary intact.
 */
export interface PluginIsotopeEnvelopeRequest {
  format: "smiles" | "molfile-v2000" | "molfile-v3000";
  structure: string;
}

export const PluginIsotopeEnvelopeRequestSchema = z
  .object({
    format: z.enum(["smiles", "molfile-v2000", "molfile-v3000"]),
    structure: NonEmptyStringSchema
  })
  .strict();

export interface PluginIsotopeEnvelopePeak {
  /**
   * The peak's position on the axis named by `positionUnit` — **read that field before labelling it.**
   *
   * For a neutral structure this is neutral-molecule mass in daltons. For a charged one it is m/z:
   * the engine subtracts the electrons and divides by |charge|, so a dication's peaks come back at
   * half its mass. The field kept the name `mass` and the doc comment said "not m/z" long after the
   * envelope contract started dividing, and the host dropped the unit on the way through — so a
   * plugin rendering a drawn dication showed 87.10 under a "Mass (Da)" header for a molecule of
   * 174.21 Da, with 0.5 spacing between isotopologues. The name is kept for compatibility; the unit
   * is what decides the label.
   */
  mass: number;
  /** Normalised to the base peak at 100. */
  relativeIntensity: number;
}

/**
 * Either the envelope, or why there is not one.
 *
 * A discriminated result rather than a throw or an empty list, because the host declines for real
 * chemical reasons a plugin has to be able to show a reader — an isotope-labelled structure cannot be
 * expressed to the engine at all. (A charged structure is no longer one of those reasons: since
 * envelope contract 2.0.0 the host answers it in m/z rather than declining, which is why
 * `positionUnit` exists.)
 */
export type PluginIsotopeEnvelopeResult =
  | {
      available: true;
      peaks: readonly PluginIsotopeEnvelopePeak[];
      /**
       * Which axis `peak.mass` is on: `"dalton"` for a neutral structure, `"thomson"` (m/z) for a
       * charged one. A renderer must label from this rather than assuming daltons — "Mass (Da)" over
       * m/z values is a mislabelled axis in exactly the case where the distinction carries the charge
       * state, and it is the case a reader is least able to catch by eye.
       */
      positionUnit: "dalton" | "thomson";
      /** What the engine dropped, and how much of the distribution survived. */
      truncation: { policy: string; threshold: number; coveredProbability?: number };
      engine: { id: string; version: string };
      /** The named choices behind these intensities — above all, which abundance table produced them. */
      conventions: readonly string[];
    }
  | { available: false; reason: string };

export interface PluginNameToStructureRequest {
  /** A systematic chemical name, e.g. "2-acetyloxybenzoic acid". */
  name: string;
}

export const PluginNameToStructureRequestSchema = z
  .object({ name: NonEmptyStringSchema })
  .strict();

/**
 * Either a structure, or why the name did not become one.
 *
 * The two failure modes are deliberately distinct, because a plugin should tell a reader different
 * things about them. `available: false` means the engine is not there to ask — a build without the
 * bundled runtime — and nothing about the name. A `parsed: false` result means the engine ran and
 * could not interpret the name, and carries the engine's own words for why.
 */
export type PluginNameToStructureResult =
  | {
      available: true;
      parsed: true;
      /** SMILES for the named compound, from the engine. Stereodescriptors are preserved. */
      smiles: string;
      source?: "opsin" | "dictionary";
      matchedName?: string;
      matchedCas?: string;
      engine: { id: string; version: string };
    }
  | {
      available: true;
      parsed: false;
      /** The engine's own diagnostic, never a synthesised one. */
      reason: string;
      engine: { id: string; version: string };
    }
  | { available: false; reason: string };

/** A molecule in the current selection, named by the host rather than plugin code. */
export interface PluginStructureToNameRequest {
  objectId: string;
}

export const PluginStructureToNameRequestSchema = z
  .object({ objectId: NonEmptyStringSchema })
  .strict();

export const PluginStructureNameKindSchema = z.enum(["preferredIupacName", "systematicName"]);
export type PluginStructureNameKind = z.infer<typeof PluginStructureNameKindSchema>;

export const PluginStructureNameDeclineCodeSchema = z.enum([
  "noVerifiedName",
  "notFullyVerified",
  "unsupportedElement",
  "unnameable",
  "engineLimit",
  "structureNotExact",
  "tooLarge"
]);
export type PluginStructureNameDeclineCode = z.infer<typeof PluginStructureNameDeclineCodeSchema>;

export const PluginStructureNameWarningCodeSchema = z.enum(["stereoLimitedEvidence", "abbreviationExpanded"]);
export type PluginStructureNameWarningCode = z.infer<typeof PluginStructureNameWarningCodeSchema>;

export const PluginStructureNameWarningSchema = z
  .object({
    code: PluginStructureNameWarningCodeSchema,
    message: NonEmptyStringSchema
  })
  .strict();
export type PluginStructureNameWarning = z.infer<typeof PluginStructureNameWarningSchema>;

const PluginStructureNameEngineSchema = z
  .object({
    id: z.literal("orthonym"),
    version: NonEmptyStringSchema
  })
  .strict();

const PluginStructureNameVerificationSchema = z
  .object({
    method: z.literal("opsin-exact-isomeric-smiles"),
    opsin: z
      .object({
        id: z.literal("opsin"),
        version: z.literal("2.9.0"),
        radicals: z.literal(true)
      })
      .strict(),
    canonicalizer: z
      .object({
        id: z.literal("rdkit-minimallib"),
        version: NonEmptyStringSchema
      })
      .strict()
  })
  .strict();

export const PluginStructureToNameResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("named"),
      name: NonEmptyStringSchema,
      kind: PluginStructureNameKindSchema,
      /** Display label is host-fixed: "Preferred IUPAC name" / "Systematic name (not the preferred IUPAC name)". */
      kindLabel: NonEmptyStringSchema,
      verification: PluginStructureNameVerificationSchema,
      engine: PluginStructureNameEngineSchema.extend({
        version: z.literal("1.0.8"),
        commit: NonEmptyStringSchema,
        tier: z.literal("valid")
      }).strict(),
      warnings: z.array(PluginStructureNameWarningSchema)
    })
    .strict(),
  z
    .object({
      status: z.literal("declined"),
      code: PluginStructureNameDeclineCodeSchema,
      reason: NonEmptyStringSchema,
      limitCode: NonEmptyStringSchema.optional(),
      engine: PluginStructureNameEngineSchema.optional()
    })
    .strict(),
  z.object({ status: z.literal("engineNotInstalled") }).strict(),
  z.object({ status: z.literal("cancelled") }).strict(),
  z.object({ status: z.literal("unsupported"), reason: NonEmptyStringSchema }).strict(),
  z
    .object({
      status: z.literal("failed"),
      code: z.enum(["engineCrashed", "timeout", "busy", "installFailed", "invalidResult"]),
      message: NonEmptyStringSchema
    })
    .strict()
]);
export type PluginStructureToNameResult = z.infer<typeof PluginStructureToNameResultSchema>;

export interface PluginStructureFromSmilesRequest {
  smiles: string;
  /** Recorded on the object so a reader can tell what produced it. Free text, e.g. a plugin name. */
  origin?: string;
}

export const PluginStructureFromSmilesRequestSchema = z
  .object({ smiles: NonEmptyStringSchema, origin: z.string().max(200).optional() })
  .strict();

/**
 * A drawable object, or why there is not one.
 *
 * The object is returned rather than inserted. A plugin gets the thing it could not build for itself
 * — atoms, bonds, and **2D coordinates** — then uses `applyPatch` for deterministic user-supplied
 * input or `proposePatch` when the result needs user review.
 */
export type PluginStructureFromSmilesResult =
  | { available: true; built: true; object: DocumentObject }
  | { available: true; built: false; reason: string }
  | { available: false; reason: string };

export const PluginChemistryPropertiesRequestSchema = z.object({
  format: z.enum(["smiles", "molfile"]),
  structure: z.string().min(1).max(5_000).refine(value => value.trim().length > 0, "Structure must not be blank")
}).strict();
export type PluginChemistryPropertiesRequest = z.infer<typeof PluginChemistryPropertiesRequestSchema>;
export const PluginChemistryPropertiesResultSchema = z.discriminatedUnion("available", [
  z.object({
    available: z.literal(true), formula: z.string().min(1), averageMass: z.number().finite(),
    monoisotopicMass: z.number().finite(), formalCharge: z.number().int(), isotopeLabelled: z.boolean(),
    method: z.object({ engine: z.literal("RDKit"), version: z.string().min(1), conventions: z.array(z.string()) }).strict()
  }).strict(),
  z.object({ available: z.literal(false), reason: z.string().min(1) }).strict()
]);
export type PluginChemistryPropertiesResult = z.infer<typeof PluginChemistryPropertiesResultSchema>;

export interface PluginChemistryAPI extends PluginRequestChemistryAPI {
  /** API 0.1.21: source composition and masses, through the host's RDKit analysis. */
  properties?(request: PluginChemistryPropertiesRequest): Promise<PluginChemistryPropertiesResult>;
  /** API 0.1.15: chemistry.compute only, during this plugin's own command. Explicit Hs;
   * independently embedded components start side by side. Only model.coords may be edited. */
  embed3d?(request: PluginEmbed3DRequest): Promise<PluginEmbed3DResult>;
  /** Audit one selected molecule in the plugin's command. Requires chemistry.compute and selection.read. */
  handoffGraph?(request: PluginHandoffGraphRequest): Promise<PluginHandoffGraphResult>;
  /** Suggest new X positions in anchor order. Requires chemistry.compute and selection.read. */
  suggestConnectionPoints?(request: PluginSuggestConnectionPointsRequest): Promise<PluginSuggestConnectionPointsResult>;
  minimize3d?(request: PluginMinimize3DRequest): Promise<PluginMinimize3DResult>;
  /** Returns native objects only; insert through documents.applyPatch. Never changes the document. */
  flatten3d?(request: PluginFlatten3DRequest): Promise<PluginFlatten3DResult>;
  isotopeEnvelope(request: PluginIsotopeEnvelopeRequest): Promise<PluginIsotopeEnvelopeResult>;
  /**
   * Lay a SMILES out as a document object a plugin can propose.
   *
   * This exists because 2D layout is the drawing application's work, not a plugin's: a plugin that
   * invented coordinates would produce a molecule with unusable geometry, and one that shipped its own
   * layout engine would be the mass-fragment demo's abundance table all over again. Optional for the
   * same version-skew reason as `nameToStructure`.
   */
  structureFromSmiles?(
    request: PluginStructureFromSmilesRequest
  ): Promise<PluginStructureFromSmilesResult>;
  /**
   * Name → structure. Optional on purpose: a host that cannot offer it simply omits it, and a plugin
   * that finds it missing reports the capability as absent rather than failing. Making it required
   * would break every existing host implementation of this interface for a capability that is, by
   * design, allowed not to be there.
   */
  nameToStructure?(request: PluginNameToStructureRequest): Promise<PluginNameToStructureResult>;
  /** Present only with chemistry.compute + native.execute + selection.read, on a host with the
   * naming-engine seam. Valid only during one of this plugin's command invocations; the host reads
   * the selected molecule itself. */
  structureToName?(request: PluginStructureToNameRequest): Promise<PluginStructureToNameResult>;
}

export const PluginPromptTextRequestSchema = z
  .object({
    title: z.string().min(1).max(200),
    label: z.string().min(1).max(200),
    placeholder: z.string().max(200).optional(),
    initialValue: z.string().optional(),
    submitLabel: z.string().max(200).optional(),
    maxLength: z.number().int().min(1).max(2_000).default(500)
  })
  .strict()
  .superRefine((request, context) => {
    if (request.initialValue !== undefined && request.initialValue.length > request.maxLength) {
      context.addIssue({
        code: z.ZodIssueCode.too_big,
        maximum: request.maxLength,
        type: "string",
        inclusive: true,
        exact: false,
        path: ["initialValue"],
        message: `Initial value must contain at most ${request.maxLength} characters.`
      });
    }
  });

export const PluginPromptTextResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("submitted"), value: z.string().min(1).max(2_000) }).strict(),
  z.object({ status: z.literal("cancelled") }).strict()
]);

export type PluginPromptTextRequest = z.input<typeof PluginPromptTextRequestSchema>;
export type NormalizedPluginPromptTextRequest = z.output<typeof PluginPromptTextRequestSchema>;
export type PluginPromptTextResult = z.infer<typeof PluginPromptTextResultSchema>;

export interface PluginDialogsAPI {
  /**
   * Asks the user for one line of text. `maxLength` and `initialValue` count UTF-16 code units, but the
   * desktop app sends the question and answer as native messages of fixed size, measured in UTF-8 after
   * JSON string escaping (a quotation mark or backslash costs 2 bytes, a control character 2 or 6): an
   * `initialValue` over 1,600 such bytes may be cut at a character boundary, and an answer over about
   * 2,800 such bytes cannot be submitted. See docs/plugin-architecture/AUTHORING.md.
   */
  promptText(request: PluginPromptTextRequest): Promise<PluginPromptTextResult>;
}

export const PluginImageSourceSchema = z.enum(["file", "screenRegion"]);

/** Host-wide limits enforced after a provider returns, before bytes reach plugin code. */
export const PluginImageMaxBytes = 25 * 1024 * 1024;
export const PluginImageMaxDimension = 8_192;

/**
 * The image formats a host hands a plugin, and so the formats the local recognition engine must
 * accept. The desktop engine keeps an identical list (`SUPPORTED_MEDIA_TYPES` in
 * apps/desktop/src-tauri/src/ocsr_engine/mod.rs), and a Rust test fails if the two differ.
 */
export const PluginImageMediaTypes = ["image/png", "image/jpeg", "image/tiff", "image/webp"] as const;

export const PluginImageRequestSchema = z
  .object({
    title: z.string().min(1).max(200),
    sources: z
      .array(PluginImageSourceSchema)
      .min(1)
      .max(2)
      .refine((sources) => new Set(sources).size === sources.length, "Image sources must be unique.")
      .default(["file", "screenRegion"])
  })
  .strict();

export const PluginProvidedImageSchema = z
  .object({
    mediaType: z.enum(PluginImageMediaTypes),
    // Uint8Array is structured-clone-safe and avoids the 4/3 expansion and duplicate allocation of
    // base64. The worker bridge preserves it as a typed array end to end.
    bytes: z.custom<Uint8Array>(
      (value) => value instanceof Uint8Array,
      "Image bytes must be provided as a Uint8Array."
    ),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    source: PluginImageSourceSchema,
    fileName: z.string().min(1).max(1_024).optional()
  })
  .strict();

export const PluginImageRequestResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("provided"), image: PluginProvidedImageSchema }).strict(),
  z.object({ status: z.literal("cancelled") }).strict(),
  z.object({ status: z.literal("unavailable"), reason: z.string().min(1).max(2_000) }).strict()
]);

export type PluginImageSource = z.infer<typeof PluginImageSourceSchema>;
export type PluginImageRequest = z.input<typeof PluginImageRequestSchema>;
export type NormalizedPluginImageRequest = z.output<typeof PluginImageRequestSchema>;
export type PluginProvidedImage = z.infer<typeof PluginProvidedImageSchema>;
export type PluginImageRequestResult = z.infer<typeof PluginImageRequestResultSchema>;

export interface PluginImagesAPI {
  requestImage(request: PluginImageRequest): Promise<PluginImageRequestResult>;
}

export const PluginRecognitionFailureCodeSchema = z.enum([
  "invalidImage",
  "recognitionFailed",
  "engineCrashed",
  "timeout",
  "busy",
  "unsupported",
  "installFailed",
  "invalidResult"
]);

export const PluginRecognitionResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recognized"), result: RecognizedStructureResultSchema }).strict(),
  z.object({ status: z.literal("engineNotInstalled") }).strict(),
  // The user cancelled the install, or the command invocation was abandoned. Nothing failed and the
  // user already knows, so a plugin should stay silent — unlike `engineNotInstalled`, which means the
  // user declined the install or it did not complete, and is worth a line of explanation.
  z.object({ status: z.literal("cancelled") }).strict(),
  z
    .object({
      status: z.literal("failed"),
      code: PluginRecognitionFailureCodeSchema,
      message: z.string().min(1).max(2_000)
    })
    .strict()
]);

export type PluginRecognitionFailureCode = z.infer<typeof PluginRecognitionFailureCodeSchema>;
export type PluginRecognitionResult = z.infer<typeof PluginRecognitionResultSchema>;

export interface PluginRecognitionAPI {
  /** Recognizes only an image returned by `images.requestImage` in this same command invocation. */
  recognizeStructure(image: PluginProvidedImage): Promise<PluginRecognitionResult>;
}

export const PluginExternalToolIdSchema = z.enum(["claude", "codex"]);
export const PluginExternalToolInstallProgressSchema = z.object({
  phase: z.enum(["checkingDisk", "downloading", "verifying", "installing", "done"]),
  message: z.string(),
  bytesDone: z.number().int().nonnegative().optional(),
  bytesTotal: z.number().int().nonnegative().optional()
}).strict();
export const PluginExternalToolStatusSchema = z
  .object({
    tool: PluginExternalToolIdSchema,
    publisher: z.string(),
    state: z.enum(["installed", "missing", "broken", "installing", "unsupported"]),
    source: z.enum(["user", "managed"]).optional(),
    path: z.string().optional(),
    version: z.string().optional(),
    pinnedVersion: z.string(),
    pinnedDownloadBytes: z.number().int().nonnegative(),
    freeDiskBytes: z.number().int().nonnegative().nullable(),
    managed: z.object({ version: z.string(), path: z.string() }).strict().optional(),
    signedIn: z.boolean().optional(),
    authMethod: z.string().optional(),
    detail: z.string().optional(),
    progress: PluginExternalToolInstallProgressSchema.optional(),
    canInstall: z.boolean(),
    consented: z.boolean(),
    probedAt: z.string()
  })
  .strict();
export const PluginExternalToolRunRequestSchema = z
  .object({
    tool: PluginExternalToolIdSchema,
    conversationId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    prompt: z.string().max(32_768),
    systemPrompt: z.string().max(65_536),
    resumeId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
    model: z.string().regex(/^[a-z0-9.-]{1,64}$/).optional(),
    effort: z.enum(["low", "medium", "high"]).optional(),
    mcpSessionId: z.string().regex(/^[A-Za-z0-9_-]{0,128}$/).optional(),
    timeoutMs: z.number().int().min(1_000).max(1_800_000).optional()
  })
  .strict();
export const PluginExternalToolRunHandleSchema = z
  .object({ runId: z.string().min(1), pid: z.number().int(), cwd: z.string().min(1), startedAt: z.string() })
  .strict();
export const PluginExternalToolRunStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("running") }).strict(),
  z.object({ state: z.literal("exited"), code: z.number().int().nullable(), signal: z.number().int().nullable().optional(), durationMs: z.number().int().nonnegative() }).strict(),
  z.object({ state: z.literal("killed"), reason: z.enum(["cancelled", "timeout", "appExit", "pluginUnregistered"]) }).strict(),
  z.object({ state: z.literal("failed"), message: z.string().min(1) }).strict()
]);
export const PluginExternalToolRunPollSchema = z
  .object({
    lines: z.array(z.object({ stream: z.enum(["stdout", "stderr"]), seq: z.number().int().nonnegative(), text: z.string(), truncated: z.boolean().optional() }).strict()),
    nextCursor: z.number().int().nonnegative(),
    droppedLines: z.number().int().nonnegative(),
    status: PluginExternalToolRunStatusSchema
  })
  .strict();
export const PluginExternalToolStatusRequestSchema = z.object({ tool: PluginExternalToolIdSchema, refresh: z.boolean().optional() }).strict();
export const PluginExternalToolInstallRequestSchema = z.object({ tool: PluginExternalToolIdSchema }).strict();
export const PluginExternalToolSignInResultSchema = z.object({ launched: z.boolean(), method: z.enum(["terminal.command", "newConsole"]), detail: z.string().optional() }).strict();
export const PluginExternalToolRunErrorSchema = z.object({
  code: z.enum(["notInstalled", "notConsented", "busy", "invalidArgs", "unknownRun", "notOwner", "spawnFailed", "limit"]),
  message: z.string()
}).strict();
export const PluginExternalToolConsentListSchema = z.array(z.object({
  tool: PluginExternalToolIdSchema,
  pluginId: z.string(),
  granted: z.boolean(),
  at: z.string()
}).strict());
export const PluginExternalToolPollRequestSchema = z
  .object({ runId: z.string().min(1), cursor: z.number().int().nonnegative(), maxLines: z.number().int().positive().max(5_000).optional(), waitMs: z.number().int().nonnegative().max(1_000).optional() })
  .strict();
export const PluginExternalToolCancelRequestSchema = z.object({ runId: z.string().min(1) }).strict();
export const PluginExternalToolClearConversationRequestSchema = z
  .object({ tool: PluginExternalToolIdSchema, conversationId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) })
  .strict();

export type PluginExternalToolId = z.infer<typeof PluginExternalToolIdSchema>;
export type PluginExternalToolStatus = z.infer<typeof PluginExternalToolStatusSchema>;
export type PluginExternalToolRunRequest = z.infer<typeof PluginExternalToolRunRequestSchema>;
export type PluginExternalToolRunHandle = z.infer<typeof PluginExternalToolRunHandleSchema>;
export type PluginExternalToolRunStatus = z.infer<typeof PluginExternalToolRunStatusSchema>;
export type PluginExternalToolRunPoll = z.infer<typeof PluginExternalToolRunPollSchema>;
export type PluginExternalToolStatusRequest = z.input<typeof PluginExternalToolStatusRequestSchema>;
export type PluginExternalToolInstallRequest = z.input<typeof PluginExternalToolInstallRequestSchema>;
export type PluginExternalToolPollRequest = z.input<typeof PluginExternalToolPollRequestSchema>;
export type PluginExternalToolCancelRequest = z.input<typeof PluginExternalToolCancelRequestSchema>;
export type PluginExternalToolClearConversationRequest = z.input<typeof PluginExternalToolClearConversationRequestSchema>;

export const AssistantCapabilityPermissions = [
  "document.read", "document.write", "selection.read", "chemistry.compute", "native.execute", "assistant.run"
] as const satisfies readonly PluginPermission[];

export interface PluginAssistantToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}
export type PluginAssistantContent = { type: "text"; text: string } |
  { type: "image"; data: string; mimeType: "image/png" };
export interface PluginAssistantToolResult {
  content: PluginAssistantContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}
export const PluginMcpToolResultSchema = z.object({
  content: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("text"), text: z.string() }).strict(),
    z.object({ type: z.literal("image"), data: z.string(), mimeType: z.literal("image/png") }).strict()
  ])),
  structuredContent: z.record(z.unknown()).optional(),
  isError: z.boolean().optional()
}).strict();
export type PluginMcpToolResult = z.infer<typeof PluginMcpToolResultSchema>;
export const PluginAssistantToolResultSchema = PluginMcpToolResultSchema;
/** Session-local tool definitions; the host also refuses collisions with its own tools. */
export const PluginAssistantExtraToolSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/, "Invalid extra tool name"),
  description: z.string().max(1_000),
  inputSchema: z.custom<Record<string, unknown>>(value =>
    value !== null && typeof value === "object" && !Array.isArray(value) &&
    isPanelPayload(value, 16_384, 16_384, true) && new TextEncoder().encode(JSON.stringify(value)).byteLength <= 16_384,
    "Extra tool inputSchema must be a JSON Schema object of at most 16 KiB")
}).strict();
export const PluginAssistantToolSessionRequestSchema = z.object({
  requestId: z.string().min(1), extraTools: z.array(PluginAssistantExtraToolSchema).max(8).optional()
}).strict();
export type PluginAssistantToolSessionRequest = z.infer<typeof PluginAssistantToolSessionRequestSchema>;
export interface PluginAssistantToolCall { sessionId: string; name: string; input: unknown }
/** Runs in the owning plugin worker; abort invalidates its capability context. */
export type PluginAssistantToolHandler = (context: PluginCommandContext, call: PluginAssistantToolCall,
  signal: AbortSignal) => PluginAssistantToolResult | Promise<PluginAssistantToolResult>;
export interface PluginAssistantAPI {
  listTools(): Promise<PluginAssistantToolDescriptor[]>;
  callTool(request: { name: string; input: unknown }): Promise<PluginAssistantToolResult>;
  /** Capture the tab and selection at Send; open one labelled history transaction. */
  beginRequest(request: { prompt: string; label?: string }): Promise<{ requestId: string }>;
  /** Ends the request; previewSvg is an optional SVG data URI, capped at 256 KiB. */
  endRequest(request: { requestId: string }): Promise<{ touchedIds: string[]; summary: string; split: boolean; previewSvg?: string }>;
  createToolSession(request: PluginAssistantToolSessionRequest): Promise<{ sessionId: string; serverName: "chemdraft"; tools: string[] }>;
  closeToolSession(request: { sessionId: string }): Promise<void>;
}

export interface PluginToolsAPI {
  status(request: PluginExternalToolStatusRequest): Promise<PluginExternalToolStatus>;
  install(request: PluginExternalToolInstallRequest): Promise<PluginExternalToolStatus>;
  signIn(request: PluginExternalToolInstallRequest): Promise<z.infer<typeof PluginExternalToolSignInResultSchema>>;
  run(request: PluginExternalToolRunRequest): Promise<PluginExternalToolRunHandle>;
  poll(request: PluginExternalToolPollRequest): Promise<PluginExternalToolRunPoll>;
  cancel(request: PluginExternalToolCancelRequest): Promise<void>;
  clearConversation(request: PluginExternalToolClearConversationRequest): Promise<void>;
}

export interface PluginRuntimeIdentity {
  id: string;
  name: string;
  version: string;
  permissions: readonly PluginPermission[];
}

export const PluginHostIdentitySchema = z.object({ name: z.literal("ChemDraft"), version: z.string().min(1) }).strict();
export type PluginHostIdentity = Readonly<z.infer<typeof PluginHostIdentitySchema>>;

/** The capabilities available during an installed plugin's setup. */
export interface PluginSetupContext {
  /** Present when the plugin declares `plugin.storage`. */
  storage?: PluginStorage;
  /** Present when the plugin declares both `apps.handoff` and `native.execute`. */
  apps?: Pick<PluginAppsAPI, "chooseApp">;
}

export interface PluginCommandContext {
  /** The running application. Older hosts may omit this field. */
  host?: PluginHostIdentity;
  /** Validated input from a host-rendered panel or canvas control. */
  input?: PluginCommandInput;
  plugin: PluginRuntimeIdentity;
  documents: PluginDocumentAPI;
  storage?: PluginStorage;
  /** Present only when the plugin declares "selection.read". */
  selection?: PluginSelectionAPI;
  /** Present only when the plugin declares "ui.panel" and the host renders panels. */
  panels?: PluginPanelAPI;
  /** Present only when the plugin declares "ui.canvas". */
  overlays?: PluginOverlaysAPI;
  /** Present only when the plugin declares "analysis.write". */
  analysis?: PluginAnalysisAPI;
  /** Present only when the plugin declares "chemistry.compute" and the host provides an engine. */
  chemistry?: PluginChemistryAPI;
  /** Present only when the plugin declares "ui.panel" and the host provides dialog UI. */
  dialogs?: PluginDialogsAPI;
  /** Present only with `image.read`; requests are valid only during this plugin's active command. */
  images?: PluginImagesAPI;
  /** Present only with image.read + ml.inference + model.load + native.execute. The host owns any
   * local-engine install and never delegates model download authority to plugin code. */
  recognition?: PluginRecognitionAPI;
  /** Present only when the plugin declares both "assistant.run" and "native.execute". */
  tools?: PluginToolsAPI;
  /** Requires "apps.handoff" and "native.execute" and an armed native menu or shared tool invocation. */
  apps?: PluginAppsAPI;
  assistant?: PluginAssistantAPI;
  /** Request lifecycle and page-space decisions (API 0.1.26). */
  requests?: PluginRequestsAPI;
  toolSessions?: PluginToolSessionsAPI;
  depiction?: PluginDepictionAPI;
  hasPermission(permission: PluginPermission): boolean;
  requirePermission(permission: PluginPermission): void;
}

export type PluginCommandHandler<Result = unknown> = (
  context: PluginCommandContext
) => Result | Promise<Result>;

export type PluginCommandResult<Result = unknown> =
  | {
      ok: true;
      data?: Result;
      warnings?: RecognitionWarning[];
      proposedPatches?: ProposedPatchReceipt[];
    }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
      };
      warnings?: RecognitionWarning[];
    };

/** A native handoff menu command can return plain-text status in its successful result data.
 * ChemDraft attributes it to the plugin and shows up to 500 Unicode code points on one line,
 * followed by an ellipsis if truncated. Native failures and cancellations take precedence.
 */
export type PluginHandoffCommandResult = PluginCommandResult<{ status: string }>;

export interface PluginManifestValidationResult {
  ok: boolean;
  manifest?: PluginManifest;
  errors: string[];
}

const pluginPermissionSet = new Set<string>(pluginPermissions);

export function isPluginPermission(value: unknown): value is PluginPermission {
  return typeof value === "string" && pluginPermissionSet.has(value);
}

export function validatePluginManifest(candidate: unknown): PluginManifestValidationResult {
  const result = PluginManifestSchema.safeParse(candidate);

  if (result.success) {
    return { ok: true, manifest: result.data, errors: [] };
  }

  return {
    ok: false,
    errors: result.error.issues.map(formatManifestIssue)
  };
}

export function parsePluginManifest(candidate: unknown): PluginManifest {
  const result = validatePluginManifest(candidate);
  if (!result.ok || !result.manifest) {
    throw new Error(`Invalid plugin manifest: ${result.errors.join(" ")}`);
  }

  return result.manifest;
}

function addDuplicateIssue(
  values: readonly string[],
  path: (string | number)[],
  label: string,
  ctx: z.RefinementCtx
): void {
  if (new Set(values).size !== values.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: `Duplicate ${label} values are not allowed.`
    });
  }
}

function collectContributionPermissions(contributions: PluginContributions): Array<{
  path: (string | number)[];
  permissions: readonly PluginPermission[];
}> {
  return [
    ...contributions.commands.map((contribution, index) => ({
      path: ["contributes", "commands", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.menus.map((contribution, index) => ({
      path: ["contributes", "menus", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...(contributions.canvasOverlays ?? []).map((contribution, index) => ({
      path: ["contributes", "canvasOverlays", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.panels.map((contribution, index) => ({
      path: ["contributes", "panels", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.toolbarButtons.map((contribution, index) => ({
      path: ["contributes", "toolbarButtons", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.toolsets.map((contribution, index) => ({
      path: ["contributes", "toolsets", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.inspectors.map((contribution, index) => ({
      path: ["contributes", "inspectors", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.templates.map((contribution, index) => ({
      path: ["contributes", "templates", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.importers.map((contribution, index) => ({
      path: ["contributes", "importers", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.exporters.map((contribution, index) => ({
      path: ["contributes", "exporters", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.analyzers.map((contribution, index) => ({
      path: ["contributes", "analyzers", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.transformers.map((contribution, index) => ({
      path: ["contributes", "transformers", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    })),
    ...contributions.recognizers.map((contribution, index) => ({
      path: ["contributes", "recognizers", index, "requiredPermissions"],
      permissions: contribution.requiredPermissions
    }))
  ];
}

function formatManifestIssue(issue: z.ZodIssue): string {
  if (issue.code === z.ZodIssueCode.invalid_enum_value) {
    const value = "received" in issue ? String(issue.received) : "<unknown>";
    if (issue.path.includes("permissions")) {
      return `Unsupported plugin permission "${value}".`;
    }
  }

  const path = issue.path.join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

// --- Per-plugin Web Worker isolation boundary (ADR-0029, M34) --------------------------------------
// The versioned message protocol and the worker-side runtime that lets a bundled plugin run in its own
// Worker with its whole capability contract crossing as async request/response messages. Kept behind
// this single SDK import so a plugin's source needs no new `@chemdraft/*` import to run in a worker.
export {
  PLUGIN_WORKER_PROTOCOL_VERSION,
  PLUGIN_WORKER_CAPABILITY_METHODS,
  PluginWorkerErrorCodes,
  isPluginApiVersionCompatible,
  supportsPluginTableInsertion,
  supportsPluginRequestTools,
  supportsPluginHandoffSelection,
  supportsPluginRefusalFields,
  isPinnedRequestToolCapability,
  checkWorkerHandshake,
  type PluginWorkerCapabilityNamespace,
  type PluginWorkerFeatures,
  type PluginWorkerErrorPayload,
  type WorkerToHostMessage,
  type HostToWorkerMessage,
  type PluginWorkerEndpoint,
  type PluginWorkerHandle
} from "./workerProtocol";

export { runPluginWorker, PluginWorkerCapabilityError, type PluginWorkerRegistration } from "./workerRuntime";
export { pluginRefusalFields, PluginRefusalLimits, type PluginRefusalDetails, type PluginRefusalFields } from "./refusal";

// --- Built plugin package (ADR-0029 §5, M35) -------------------------------------------------------
// The `manifest.json` contract of the installable zip: a superset of PluginManifest carrying the built
// entry filename plus packaging provenance. Shared by the `plugin:package` tool that writes it and the
// host that reads it, so a package stays loadable without this monorepo.
export {
  PACKAGED_PLUGIN_MANIFEST_FILE,
  PACKAGED_PLUGIN_PROVENANCE_KEY,
  PackagedPluginProvenanceSchema,
  createPackagedPluginManifestDocument,
  isPackagedPluginManifestDocument,
  parsePackagedPluginManifest,
  type PackagedPluginManifest,
  type PackagedPluginManifestDocument,
  type PackagedPluginProvenance
} from "./packageManifest";
