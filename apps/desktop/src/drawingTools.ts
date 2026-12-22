import { bondDrawingToolCommandId } from "./bondToolCommands";
import type { CommandSpec } from "./commands";
import { canonicalCommandId } from "./renamedCommands";
import { detectShortcutPlatform, type ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { modifierLabels } from "./modifierLabels";

export type DrawingToolKind = "selection" | "bond" | "atom" | "ring" | "text" | "arrow" | "charge" | "bracket" | "art";
export type ToolActivationOutcome = "activated" | "unavailable" | "ignored";

export interface DrawingToolDefinition {
  commandId: string;
  title: string;
  kind: DrawingToolKind;
  category: string;
  icon: CommandSpec["icon"];
  defaultShortcut?: string;
  usageHint?: DrawingToolUsageHint;
  disabledReason?: string;
}

export interface DrawingToolUsageHint {
  action: string;
  optionalActions: string;
  endActions: string;
}

export interface ActiveToolState {
  activeCommandId: string;
  activeKind: DrawingToolKind;
  lastOutcome: ToolActivationOutcome;
  lastCommandId: string;
  unavailableReason?: string;
}

export interface ToolActivationResult {
  state: ActiveToolState;
  outcome: ToolActivationOutcome;
  status: string;
}

const orbitalUsageHint = usageHint("click a tip or canvas", "drag to orient (Shift snaps to 15°)", "Esc selects");
const artShapeUsageHint = usageHint("click canvas", "select object to edit", "Esc exits");
const artPathUsageHint = usageHint("click canvas", "drag handles after selecting", "Esc exits");

export const coreDrawingToolDefinitions = [
  {
    commandId: "tool.select",
    title: "Selection Tool",
    kind: "selection",
    category: "selection",
    icon: "select",
    defaultShortcut: "V",
    usageHint: usageHint("click object or canvas", "drag moves or selects", "choose another tool")
  },
  {
    commandId: "tool.lasso",
    title: "Lasso Selection",
    kind: "selection",
    category: "selection",
    icon: "lasso",
    defaultShortcut: "L",
    usageHint: usageHint("drag around objects", "Option subtracts", "Esc exits")
  },
  {
    commandId: "tool.art.directEdit",
    title: "Direct Edit",
    kind: "selection",
    category: "art",
    icon: "select",
    usageHint: usageHint("drag art handles", "double-click object for transform", "Esc exits")
  },
  {
    commandId: "tool.eraser",
    title: "Eraser Tool",
    kind: "selection",
    category: "selection",
    icon: "select",
    defaultShortcut: "E",
    usageHint: usageHint("click or drag over objects", "drag marquee deletes touched", "Esc exits")
  },
  {
    commandId: "tool.bond",
    title: "Single Bond",
    kind: "bond",
    category: "structure",
    icon: "bond",
    defaultShortcut: "M",
    usageHint: usageHint("click canvas or atom", "click atom to extend", "Esc exits")
  },
  {
    commandId: bondDrawingToolCommandId("double"),
    title: "Double Bond",
    kind: "bond",
    category: "structure",
    icon: "doubleBond",
    usageHint: usageHint("click canvas or atom", "click bond to set its order", "Esc exits")
  },
  {
    commandId: bondDrawingToolCommandId("triple"),
    title: "Triple Bond",
    kind: "bond",
    category: "structure",
    icon: "tripleBond",
    usageHint: usageHint("click canvas or atom", "click bond to set its order", "Esc exits")
  },
  {
    commandId: bondDrawingToolCommandId("double", "either"),
    title: "E/Z-unspecified Double Bond",
    kind: "bond",
    category: "structure",
    icon: "eitherDoubleBond",
    usageHint: usageHint("click canvas or atom", "click bond to leave E/Z unspecified", "Esc exits")
  },
  {
    commandId: bondDrawingToolCommandId("double", "dashed"),
    title: "Double Bond, One Line Dashed",
    kind: "bond",
    category: "structure",
    icon: "dashedDoubleBond",
    usageHint: usageHint("click canvas or atom", "click bond to dash one line", "Esc exits")
  },
  {
    commandId: "tool.wedgeBond",
    title: "Solid Wedge Bond",
    kind: "bond",
    category: "structure",
    icon: "bond",
    usageHint: usageHint("click canvas or atom", "click atom to extend", "Esc exits")
  },
  {
    commandId: "tool.hashedBond",
    title: "Hashed Wedge Bond",
    kind: "bond",
    category: "structure",
    icon: "bond",
    usageHint: usageHint("click canvas or atom", "click atom to extend", "Esc exits")
  },
  {
    commandId: "tool.wavyBond",
    title: "Wavy bond",
    kind: "bond",
    category: "structure",
    icon: "wavyBond",
    usageHint: usageHint("click canvas or atom", "click bond to apply, again to reverse", "Esc exits")
  },
  {
    commandId: "tool.dashedBond",
    title: "Dashed Bond",
    kind: "bond",
    category: "structure",
    icon: "bond",
    usageHint: usageHint("click canvas or atom", "click atom to extend", "Esc exits")
  },
  {
    commandId: "tool.boldBond",
    title: "Bold Bond",
    kind: "bond",
    category: "structure",
    icon: "bond",
    usageHint: usageHint("click canvas or atom", "click atom to extend", "Esc exits")
  },
  {
    commandId: "tool.chain",
    title: "Chain Tool",
    kind: "bond",
    category: "structure",
    icon: "chain",
    defaultShortcut: "C",
    usageHint: usageHint("press and drag on canvas or atom", "drag length sets the carbon count", "Esc exits")
  },
  {
    commandId: "tool.chainFlexible",
    title: "Flexible Chain Tool",
    kind: "bond",
    category: "structure",
    icon: "chainFlexible",
    usageHint: usageHint("press and drag on canvas or atom", "the chain bends to follow the pointer path", "Esc exits")
  },
  {
    commandId: "tool.atom",
    title: "Atom Label Tool",
    kind: "atom",
    category: "structure",
    icon: "atom",
    usageHint: usageHint("click atom to edit its label", "type an element symbol", "Esc exits")
  },
  {
    commandId: "tool.cyclopropane",
    title: "Cyclopropane Template",
    kind: "ring",
    category: "structure",
    icon: "ring3",
    usageHint: usageHint("click canvas, atom, or bond", "attach at an atom or fuse at a bond", "Esc exits")
  },
  {
    commandId: "tool.cyclobutane",
    title: "Cyclobutane Template",
    kind: "ring",
    category: "structure",
    icon: "ring4",
    usageHint: usageHint("click canvas, atom, or bond", "attach at an atom or fuse at a bond", "Esc exits")
  },
  {
    commandId: "tool.cycloheptane",
    title: "Cycloheptane Template",
    kind: "ring",
    category: "structure",
    icon: "ring7",
    usageHint: usageHint("click canvas, atom, or bond", "attach at an atom or fuse at a bond", "Esc exits")
  },
  {
    commandId: "tool.cyclooctane",
    title: "Cyclooctane Template",
    kind: "ring",
    category: "structure",
    icon: "ring8",
    usageHint: usageHint("click canvas, atom, or bond", "attach at an atom or fuse at a bond", "Esc exits")
  },
  {
    commandId: "tool.cyclopentane",
    title: "Cyclopentane Template",
    kind: "ring",
    category: "structure",
    icon: "ring",
    defaultShortcut: "R",
    usageHint: usageHint("click canvas or atom", "click atom to attach", "Esc exits")
  },
  {
    commandId: "tool.cyclohexane",
    title: "Cyclohexane Template",
    kind: "ring",
    category: "structure",
    icon: "ring",
    usageHint: usageHint("click canvas or atom", "click atom to attach", "Esc exits")
  },
  {
    commandId: "tool.benzene",
    title: "Benzene Template",
    kind: "ring",
    category: "structure",
    icon: "ring",
    usageHint: usageHint("click canvas or atom", "click atom to attach", "Esc exits")
  },
  {
    commandId: "tool.chairCyclohexaneA",
    title: "Chair Cyclohexane Template A",
    kind: "ring",
    category: "structure",
    icon: "ring",
    usageHint: usageHint("click canvas or atom", "click atom to attach", "Esc exits")
  },
  {
    commandId: "tool.chairCyclohexaneB",
    title: "Chair Cyclohexane Template B",
    kind: "ring",
    category: "structure",
    icon: "ring",
    usageHint: usageHint("click canvas or atom", "click atom to attach", "Esc exits")
  },
  {
    commandId: "tool.text",
    title: "Text Tool",
    kind: "text",
    category: "annotation",
    icon: "text",
    defaultShortcut: "T",
    usageHint: usageHint("click canvas to type", "edit selected text", "Esc exits")
  },
  {
    commandId: "tool.charge",
    title: "Charge and Electron Tools",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("click atom or canvas", "long-press button for other symbols", "Esc exits")
  },
  {
    commandId: "tool.plus",
    title: "Positive Charge Tool",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    defaultShortcut: "+",
    usageHint: usageHint("click atom or canvas", "hover atom targets charge", "Esc exits")
  },
  {
    commandId: "tool.minus",
    title: "Negative Charge Tool",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    defaultShortcut: "-",
    usageHint: usageHint("click atom or canvas", "hover atom targets charge", "Esc exits")
  },
  {
    commandId: "tool.plusPlain",
    title: "Plain Positive Charge Tool",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("click atom or canvas", "hover atom targets charge", "Esc exits")
  },
  {
    commandId: "tool.minusPlain",
    title: "Plain Negative Charge Tool",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("click atom or canvas", "hover atom targets charge", "Esc exits")
  },
  {
    commandId: "tool.radicalCation",
    title: "Radical Cation Tool",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("click atom or canvas", "hover atom targets charge", "Esc exits")
  },
  {
    commandId: "tool.radicalAnion",
    title: "Radical Anion Tool",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("click atom or canvas", "hover atom targets charge", "Esc exits")
  },
  {
    commandId: "tool.radical",
    title: "Radical Tool",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("click atom or canvas", "hover atom targets electron", "Esc exits")
  },
  {
    commandId: "tool.mechanismArrow",
    title: "Electron Pair Push Arrow",
    kind: "arrow",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("drag atom/charge to atom/charge", "drag handles to snake the curve", "Esc exits")
  },
  {
    commandId: "tool.mechanismFishhook",
    title: "Half-Headed Arrow (Radical, One Electron)",
    kind: "arrow",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("drag atom/charge to atom/charge to draw a fishhook", "drag handles to snake the curve", "Esc exits")
  },
  {
    commandId: "tool.lonePair",
    title: "Lone Pair Tool",
    kind: "charge",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("click atom or canvas", "hover atom targets electrons", "Esc exits")
  },
  {
    commandId: "tool.bracket",
    title: "Curly Bracket Tool",
    kind: "bracket",
    category: "annotation",
    icon: "bracket",
    usageHint: usageHint("drag around a repeat unit", "click to place a default pair", "Esc exits")
  },
  {
    commandId: "tool.squareBracket",
    title: "Square Bracket Tool",
    kind: "bracket",
    category: "annotation",
    icon: "bracket",
    usageHint: usageHint("drag around a repeat unit", "click to place a default pair", "Esc exits")
  },
  {
    commandId: "tool.roundBracket",
    title: "Round Bracket Tool",
    kind: "bracket",
    category: "annotation",
    icon: "roundBracket",
    usageHint: usageHint("drag around a repeat unit", "click to place a default pair", "Esc exits")
  },
  {
    commandId: "tool.dagger",
    title: "Dagger Symbol Tool",
    kind: "text",
    category: "annotation",
    icon: "charge",
    usageHint: usageHint("click canvas to stamp ‡", "keep clicking to repeat", "Esc exits")
  },
  {
    commandId: "tool.symbol",
    title: "Symbol Tool Group",
    kind: "text",
    category: "annotation",
    icon: "text",
    usageHint: usageHint("click canvas to stamp °", "long-press button for other symbols", "Esc exits")
  },
  {
    commandId: "tool.symbol.degree",
    title: "Degree Symbol Tool",
    kind: "text",
    category: "annotation",
    icon: "text",
    usageHint: usageHint("click canvas to stamp °", "keep clicking to repeat", "Esc exits")
  },
  {
    commandId: "tool.symbol.plusMinus",
    title: "Plus-Minus Symbol Tool",
    kind: "text",
    category: "annotation",
    icon: "text",
    usageHint: usageHint("click canvas to stamp ±", "keep clicking to repeat", "Esc exits")
  },
  {
    commandId: "tool.symbol.angstrom",
    title: "Angstrom Symbol Tool",
    kind: "text",
    category: "annotation",
    icon: "text",
    usageHint: usageHint("click canvas to stamp Å", "keep clicking to repeat", "Esc exits")
  },
  {
    commandId: "tool.symbol.delta",
    title: "Delta Symbol Tool",
    kind: "text",
    category: "annotation",
    icon: "text",
    usageHint: usageHint("click canvas to stamp Δ", "keep clicking to repeat", "Esc exits")
  },
  {
    commandId: "tool.symbol.centerDot",
    title: "Center Dot Symbol Tool",
    kind: "text",
    category: "annotation",
    icon: "text",
    usageHint: usageHint("click canvas to stamp ·", "keep clicking to repeat", "Esc exits")
  },
  {
    commandId: "tool.symbol.prime",
    title: "Prime Symbol Tool",
    kind: "text",
    category: "annotation",
    icon: "text",
    usageHint: usageHint("click canvas to stamp ′", "keep clicking to repeat", "Esc exits")
  },
  {
    commandId: "tool.reactionArrow",
    title: "Reaction Arrow",
    kind: "arrow",
    category: "arrows",
    icon: "export",
    usageHint: usageHint("click or drag on canvas", "drag sets length and angle", "Esc exits")
  },
  {
    commandId: "tool.resonanceArrow",
    title: "Resonance Arrow",
    kind: "arrow",
    category: "arrows",
    icon: "export",
    usageHint: usageHint("click or drag on canvas", "drag sets length and angle", "Esc exits")
  },
  {
    commandId: "tool.equilibriumArrow",
    title: "Equilibrium Arrow",
    kind: "arrow",
    category: "arrows",
    icon: "export",
    usageHint: usageHint("click or drag on canvas", "drag sets length and angle", "Esc exits")
  },
  {
    commandId: "tool.retroArrow",
    title: "Retrosynthesis Arrow",
    kind: "arrow",
    category: "arrows",
    icon: "export",
    usageHint: usageHint("click or drag on canvas", "drag sets length and angle", "Esc exits")
  },
  ...artDrawingToolDefinitions()
] as const satisfies readonly DrawingToolDefinition[];

const drawingToolDefinitionByCommandId: ReadonlyMap<string, DrawingToolDefinition> = new Map(
  coreDrawingToolDefinitions.map((definition) => [definition.commandId, definition])
);

export function createActiveToolState(initialCommandId = "tool.select"): ActiveToolState {
  const definition = drawingToolDefinitionByCommandId.get(initialCommandId)
    ?? drawingToolDefinitionByCommandId.get("tool.select");

  if (!definition) {
    throw new Error("ChemDraft drawing tools must define tool.select.");
  }

  return {
    activeCommandId: definition.commandId,
    activeKind: definition.kind,
    lastOutcome: "activated",
    lastCommandId: definition.commandId
  };
}

export function isDrawingToolCommand(commandId: string): boolean {
  return drawingToolDefinitionByCommandId.has(commandId);
}

export function getDrawingToolDefinition(commandId: string): DrawingToolDefinition | undefined {
  return drawingToolDefinitionByCommandId.get(commandId);
}

export function drawingToolStatusLabel(
  commandId: string,
  title?: string,
  platform: ShortcutPlatform = detectShortcutPlatform()
): string {
  const definition = getDrawingToolDefinition(commandId);
  const statusTitle = compactToolStatusTitle(title ?? definition?.title ?? "Tool");
  const usageHint = definition && drawingToolUsageHint(definition, platform);
  return usageHint
    ? `${statusTitle}: ${formatDrawingToolUsageHint(usageHint)}`
    : `${title ?? definition?.title ?? commandId} active`;
}

export function formatDrawingToolUsageHint(hint: DrawingToolUsageHint): string {
  return `${hint.action}; ${hint.optionalActions}; ${hint.endActions}`;
}

export function withStandaloneDrawingToolCommands(commands: readonly CommandSpec[]): CommandSpec[] {
  const knownCommandIds = new Set(commands.map((command) => command.id));
  const standaloneCommands = coreDrawingToolDefinitions
    .filter((definition) => !knownCommandIds.has(definition.commandId))
    .map(drawingToolDefinitionToCommandSpec);

  return dedupeCommandSpecs([...commands, ...standaloneCommands]);
}

/** The declared set of tool ids that ship visibly in toolsets but still await their wiring slice
 *  (docs/shipped/README.md, Toolbar Wiring and Honesty). Declaration is deliberate: stub-ness
 *  cannot be derived from disabled state alone, because selection-dependent commands
 *  (layout.align*, boolean ops) are also disabled-with-reason in the manifest yet have live
 *  behavior. The customize gallery excludes these ids so a stub can never be dragged onto a real
 *  toolbar; each wiring slice shrinks this set and it must reach empty at closeout. */
export const TRANSITIONAL_STUB_COMMAND_IDS: ReadonlySet<string> = new Set([]);

/**
 * Style-preset suffixes: the same shape as its base tool, drawn with a canned style.
 *
 * These are what "compat-only variant" means. An *angle* variant like `tool.art.arc120` draws
 * something the base tool cannot, and is a real tool that simply is not on a default toolbar.
 */
const artStylePresetSuffixes = ["Dashed", "Filled", "Gloss", "Shadow", "Bold"] as const;

/**
 * Whether an art command is a preset variant kept only for compatibility.
 *
 * The dashed/gloss/filled/shadow variants stay registered so older documents and plugins keep
 * resolving them, but they are deliberately absent from every shipped toolbar — the same reasoning
 * that retired `tool.shapeShadow`. Offering them in Customize would let a user put a supposedly
 * retired tool back.
 *
 * `shippedCommandIds` must be the *shipped* manifest's ids, never a customized registry's: keyed off
 * the user's own layout, "not currently on a toolbar" would hide every tool the moment it was
 * removed, so Customize could not put it back. Absence from the manifest is not sufficient either —
 * `tool.art.directEdit` and `tool.art.arc120` are live tools that ship on no default toolbar, and
 * the earlier prefix-only rule swallowed both. A command must be a style preset *and* unshipped.
 */
export function isCompatOnlyArtVariantCommandId(
  commandId: string,
  shippedCommandIds: ReadonlySet<string>
): boolean {
  if (!commandId.startsWith("tool.art.") || shippedCommandIds.has(commandId)) {
    return false;
  }
  return artStylePresetSuffixes.some((suffix) => commandId.endsWith(suffix));
}

export function getDrawingToolCommandSpecs(commands: readonly CommandSpec[]): CommandSpec[] {
  return withStandaloneDrawingToolCommands(commands)
    .filter((command) => isDrawingToolCommand(command.id))
    .map((command) => mergeDrawingToolCommandSpec(command));
}

export function activateDrawingToolCommand(
  currentState: ActiveToolState,
  command: CommandSpec,
  platform: ShortcutPlatform = detectShortcutPlatform()
): ToolActivationResult {
  // A renamed id activates whatever replaced it. The legacy semantic-arrow ids can still arrive
  // from a menu, a shortcut, or persisted state that predates the rename, and following them
  // reached the retired `reaction-arrow` builder — an object with none of the current arrow
  // mechanics. Redirect once, here, so every downstream lookup sees the canonical tool.
  const canonicalId = canonicalCommandId(command.id);
  const resolvedCommand = canonicalId === command.id ? command : { ...command, id: canonicalId };
  const definition = getDrawingToolDefinition(resolvedCommand.id);
  if (!definition) {
    return {
      state: {
        ...currentState,
        lastOutcome: "ignored",
        lastCommandId: command.id
      },
      outcome: "ignored",
      status: `${command.title} command routed`
    };
  }

  const normalizedCommand = mergeDrawingToolCommandSpec(resolvedCommand);
  const disabledReason = normalizedCommand.enabled === false
    ? normalizedCommand.disabledReason ?? "Tool unavailable"
    : undefined;
  if (disabledReason) {
    return {
      state: {
        ...currentState,
        lastOutcome: "unavailable",
        lastCommandId: command.id,
        unavailableReason: disabledReason
      },
      outcome: "unavailable",
      status: `${normalizedCommand.title} unavailable: ${disabledReason}`
    };
  }

  return {
    state: {
      activeCommandId: normalizedCommand.id,
      activeKind: definition.kind,
      lastOutcome: "activated",
      lastCommandId: normalizedCommand.id
    },
    outcome: "activated",
    status: drawingToolStatusLabel(normalizedCommand.id, normalizedCommand.title, platform)
  };
}

function drawingToolDefinitionToCommandSpec(definition: DrawingToolDefinition): CommandSpec {
  return {
    id: definition.commandId,
    title: definition.title,
    icon: definition.icon,
    source: "core",
    category: definition.category,
    description: `${definition.title} drawing tool`,
    shortcut: definition.defaultShortcut,
    defaultShortcut: definition.defaultShortcut,
    enabled: definition.disabledReason ? false : true,
    disabledReason: definition.disabledReason
  };
}

function mergeDrawingToolCommandSpec(command: CommandSpec): CommandSpec {
  const definition = getDrawingToolDefinition(command.id);
  if (!definition) {
    return command;
  }

  const disabledReason = command.enabled === true
    ? command.disabledReason
    : command.disabledReason ?? definition.disabledReason;

  return {
    ...command,
    title: command.title || definition.title,
    icon: command.icon ?? definition.icon,
    category: command.category ?? definition.category,
    description: command.description ?? `${definition.title} drawing tool`,
    source: command.source ?? "core",
    defaultShortcut: command.defaultShortcut ?? definition.defaultShortcut,
    shortcut: command.shortcut ?? definition.defaultShortcut,
    enabled: command.enabled ?? (disabledReason ? false : true),
    disabledReason
  };
}

function compactToolStatusTitle(title: string): string {
  return title
    .replace(/ Tool$/, "")
    .replace(/ Selection$/, "")
    .replace(/ Template$/, "");
}

function usageHint(action: string, optionalActions: string, endActions: string): DrawingToolUsageHint {
  return { action, optionalActions, endActions };
}

function drawingToolUsageHint(
  definition: DrawingToolDefinition,
  platform: ShortcutPlatform
): DrawingToolUsageHint | undefined {
  const labels = modifierLabels(platform);
  switch (definition.commandId) {
    case "tool.lasso":
      return usageHint("drag around objects", `${labels.option} subtracts`, "Esc exits");
    case "tool.art.eyedropper":
      return usageHint("click source art", `${labels.optionGlyph} copies full appearance`, "Esc exits");
    default:
      return definition.usageHint;
  }
}

function dedupeCommandSpecs(commands: readonly CommandSpec[]): CommandSpec[] {
  const byId = new Map<string, CommandSpec>();
  commands.forEach((command) => {
    if (!byId.has(command.id)) {
      byId.set(command.id, command);
    }
  });

  return [...byId.values()];
}

function artDrawingToolDefinitions(): DrawingToolDefinition[] {
  const tools = [
    ["tool.art.circle", "Circle", "bracket", artShapeUsageHint],
    ["tool.art.circleDashed", "Dashed Circle", "bracket", artShapeUsageHint],
    ["tool.art.circleGloss", "Gloss Circle", "style", artShapeUsageHint],
    ["tool.art.circleFilled", "Filled Circle", "style", artShapeUsageHint],
    ["tool.art.circleShadow", "Shadow Circle", "bracket", artShapeUsageHint],
    ["tool.art.ellipse", "Ellipse", "bracket", artShapeUsageHint],
    ["tool.art.ellipseDashed", "Dashed Ellipse", "bracket", artShapeUsageHint],
    ["tool.art.ellipseGloss", "Gloss Ellipse", "style", artShapeUsageHint],
    ["tool.art.ellipseFilled", "Filled Ellipse", "style", artShapeUsageHint],
    ["tool.art.ellipseShadow", "Shadow Ellipse", "bracket", artShapeUsageHint],
    ["tool.art.roundedRect", "Rounded Rectangle", "bracket", artShapeUsageHint],
    ["tool.art.roundedRectDashed", "Dashed Rounded Rectangle", "bracket", artShapeUsageHint],
    ["tool.art.roundedRectGloss", "Gloss Rounded Rectangle", "style", artShapeUsageHint],
    ["tool.art.roundedRectFilled", "Filled Rounded Rectangle", "style", artShapeUsageHint],
    ["tool.art.roundedRectShadow", "Shadow Rounded Rectangle", "bracket", artShapeUsageHint],
    ["tool.art.rect", "Rectangle", "bracket", artShapeUsageHint],
    ["tool.art.rectDashed", "Dashed Rectangle", "bracket", artShapeUsageHint],
    ["tool.art.rectGloss", "Gloss Rectangle", "style", artShapeUsageHint],
    ["tool.art.rectFilled", "Filled Rectangle", "style", artShapeUsageHint],
    ["tool.art.rectShadow", "Shadow Rectangle", "bracket", artShapeUsageHint],
    ["tool.art.line", "Line", "bond", artPathUsageHint],
    ["tool.art.lineDashed", "Dashed Line", "bond", artPathUsageHint],
    ["tool.art.lineWavy", "Wavy Line", "mechanism", artPathUsageHint],
    ["tool.art.lineBold", "Bold Line", "bond", artPathUsageHint],
    ["tool.art.pen", "Pen", "mechanism", usageHint("click points", "drag handles", "Enter ends, Esc cancels")],
    ["tool.art.polyline", "Polyline", "bond", usageHint("click points", "Backspace removes point", "Enter/double-click ends, Esc cancels")],
    ["tool.art.scissors", "Scissors", "select", usageHint("click path to split", "click path for more", "Esc exits")],
    ["tool.art.measure", "Tape Measure", "align", usageHint("drag between points", "Shift constrains angle", "Esc exits")],
    ["tool.art.pencil", "Pencil", "mechanism", usageHint("drag to draw", "keep dragging to continue", "release ends, Esc cancels")],
    ["tool.art.brush", "Brush", "style", usageHint("drag to paint", "keep dragging to continue", "release ends, Esc cancels")],
    ["tool.art.eyedropper", "Eyedropper", "style", usageHint("click source art", "⌥ copies full appearance", "Esc exits")],
    ["tool.art.arrow", "Arrow", "export", artPathUsageHint],
    ["tool.art.reactionArrow", "Reaction Arrow", "export", artPathUsageHint],
    ["tool.art.reactionArrowBold", "Reaction Arrow (Large Head)", "export", artPathUsageHint],
    ["tool.art.reactionArrowDashed", "Dashed Reaction Arrow", "export", artPathUsageHint],
    ["tool.art.resonanceArrow", "Resonance Arrow", "export", artPathUsageHint],
    ["tool.art.equilibriumArrow", "Equilibrium Arrow", "export", artPathUsageHint],
    ["tool.art.retroArrow", "Retrosynthesis Arrow", "export", artPathUsageHint],
    ["tool.art.noReactionArrow", "No-Reaction Arrow", "export", artPathUsageHint],
    ["tool.art.arc270", "Three-quarter Arc", "export", artPathUsageHint],
    ["tool.art.arc270Dashed", "Dashed Three-quarter Arc", "export", artPathUsageHint],
    ["tool.art.arc180", "Half Arc", "export", artPathUsageHint],
    ["tool.art.arc180Dashed", "Dashed Half Arc", "export", artPathUsageHint],
    ["tool.art.arc120", "One-third Arc", "export", artPathUsageHint],
    ["tool.art.arc120Dashed", "Dashed One-third Arc", "export", artPathUsageHint],
    ["tool.art.arc90", "Quarter Arc", "export", artPathUsageHint],
    ["tool.art.arc90Dashed", "Dashed Quarter Arc", "export", artPathUsageHint],
    ["tool.lobe", "Orbital Lobe", "atom", orbitalUsageHint],
    ["tool.shadedLobe", "Shaded Orbital Lobe", "atom", orbitalUsageHint],
    ["tool.pOrbital", "p Orbital", "atom", orbitalUsageHint],
    ["tool.sOrbital", "s Orbital", "atom", orbitalUsageHint]
  ] as const;

  return tools.map(([commandId, title, icon, usageHint]) => ({
    commandId,
    title,
    kind: "art",
    category: "art",
    icon,
    usageHint
  } satisfies DrawingToolDefinition));
}
