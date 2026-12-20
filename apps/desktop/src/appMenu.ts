import type { ShortcutOverrides } from "@chemdraft/shortcut-engine";
import { detectShortcutPlatform, type ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { REPORT_BUG_COMMAND_ID } from "./problemReports";
import { structureSearchCommands } from "./structureSearch";
import { STRUCTURE_SEARCH_DEFAULT_ENABLED } from "./structureSearchSettings";
import { convertTextToAtomLabelCommandId, nativeStylePresetActions, structureInteractive3dCommandId } from "./commands";
import { formatShortcutLabel } from "./toolsets";
import { ACTUAL_SIZE_COMMAND_ID } from "./documentZoom";
import { VIBE_CODE_STARTER_COMMAND_ID, vibeCodeStarterCommand } from "./commands/vibeCodeStarter";

/**
 * Declarative model for the in-viewport application menu bar.
 *
 * On the Tauri desktop build the File/Edit/View/… menus live in the native OS menu
 * (`apps/desktop/src-tauri/src/lib.rs`, `create_app_menu_for_toolsets`). The browser build has no
 * native menu, so `MenuBar.tsx` renders this model inside the viewport and dispatches each item
 * through the SAME frontend command registry the native menu routes to (`invokeCommandRef`).
 *
 * This file is the single source of truth for the web menu's structure. It intentionally mirrors
 * the native menu's routed commands one-for-one; `appMenu.test.ts` reads `MENU_COMMAND_IDS` out of
 * `lib.rs` and fails if the two ever drift, so a command added to (or removed from) one side must
 * be reflected in the other.
 *
 * Deliberately omitted from the web bar (they are OS-level, not in-document actions):
 * Services/Hide/Quit, the Window menu (minimize/maximize), and File ▸
 * Close Window / Quit. The Linux native menu builds its Window items from the registry commands in
 * `windowCommands.ts` (`LINUX_WINDOW_COMMAND_IDS` in lib.rs), routed apart from `MENU_COMMAND_IDS`. File ▸ Check for Updates is also native-only because Sparkle owns its UI and
 * lifecycle rather than the frontend command registry.
 */

import { aboutCommand } from "./about/aboutCommand";
import { SHOW_TOUR_COMMAND, TOUR_TITLE } from "./tour/tourCommands";

/** A leaf item that invokes a registry command when clicked. */
export interface AppMenuCommand {
  kind: "command";
  /** Stable key/id for React + DOM. */
  id: string;
  /** Command id dispatched through the frontend command registry. */
  commandId: string;
  label: string;
  /** Platform-formatted keyboard hint, e.g. "⇧⌘S" or "Ctrl+Shift+S". */
  shortcut?: string;
  /** The raw accelerator the hint was formatted from, e.g. "Shift+Cmd+S", for checking it binds. */
  accelerator?: string;
  enabled: boolean;
  /** When defined the item renders a checkmark slot reflecting current state. */
  checked?: boolean;
  /**
   * True when the native menu implements this via an OS `PredefinedMenuItem` (cut/copy/paste)
   * rather than a routed `MENU_COMMAND_IDS` entry. The web bar routes it to an explicit command id
   * instead, so the native-sync test excludes these from its `MENU_COMMAND_IDS` comparison.
   */
  nativePredefined?: boolean;
  /**
   * True when the item was contributed by the plugin runtime (a bundled plugin's manifest, or a
   * desktop plugin-runtime affordance) rather than the core native menu. These sync dynamically
   * into the native menu, so like {@link nativePredefined} they are excluded from `MENU_COMMAND_IDS`
   * drift comparison and dispatched through the plugin host instead of the core registry.
   */
  pluginContributed?: boolean;
  /** Core command synced through the dynamic native menu, dispatched through the core registry. */
  coreRouted?: boolean;
}

export interface AppMenuSubmenu {
  kind: "submenu";
  id: string;
  label: string;
  items: AppMenuItem[];
}

export interface AppMenuSeparator {
  kind: "separator";
  id: string;
}

export type AppMenuItem = AppMenuCommand | AppMenuSubmenu | AppMenuSeparator;

export interface AppMenuSection {
  id: string;
  label: string;
  items: AppMenuItem[];
}

/**
 * Where the Preferences command sits in the menu bar, as the user reads it.
 *
 * macOS: the ChemDraft application menu. The native item (`preferences_menu_item` in lib.rs) is
 * titled "Preferences…", and AppKit shows that application-menu item as "Settings…" on current
 * macOS, so the label here is the one on screen. Windows and Linux: the File menu, "Preferences…".
 * The web menu model and the guided tour both read this, so they cannot drift apart.
 */
export function preferencesMenuPlacement(platform: ShortcutPlatform): { menu: string; label: string } {
  return platform === "macos" ? { menu: "ChemDraft", label: "Settings…" } : { menu: "File", label: "Preferences…" };
}

/** The Plugins menu and its fixed items. The same labels on every platform; the guided tour quotes them. */
export const PLUGINS_MENU_LABELS = {
  menu: "Plugins",
  manager: "Add or Remove Plugins…",
  vibeCode: vibeCodeStarterCommand.title
} as const;

/** A toolbar toggle entry for the View ▸ Toolbars submenu (mirrors the native dynamic submenu). */
export interface AppMenuToolbarToggle {
  id: string;
  commandId: string;
  title: string;
  checked: boolean;
}

/** A plugin-runtime menu item plus the section it belongs in (e.g. `location: "analyze"`). */
export interface PluginAppMenuItem {
  location: string;
  command: AppMenuCommand;
}

/** Drawing styles use the existing dynamic native-menu bridge on both desktop platforms. */
export function nativeStylePresetMenuItems(): PluginAppMenuItem[] {
  return nativeStylePresetActions.map(action => ({
    location: "structure",
    command: {
      kind: "command", id: `menu.${action.id}`, commandId: action.id,
      label: `Drawing style: ${action.title}`, enabled: true, coreRouted: true
    }
  }));
}

export interface AppMenuContext {
  structureSearchEnabled?: boolean;
  hasSearchableStructure?: boolean;
  /** Explicit in tests so both desktop conventions can be checked from one host. */
  platform?: ShortcutPlatform;
  /** Number of installed plugins with a cached update offer. */
  availablePluginUpdateCount?: number;
  rulersVisible: boolean;
  crosshairsVisible: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  hasSelectedMolecule: boolean;
  /** Frontend text-label command availability; supplied by the document window. */
  canConvertTextToAtomLabel?: boolean;
  /** Whether a selected atom has an isotope to clear (`atom.clearIsotope`); supplied by the document window. */
  canClearIsotope?: boolean;
  /** Dynamic View ▸ Toolbars entries, e.g. from `getToolbarsMenuModel(visibleToolsetIds, registry)`. */
  toolbars: readonly AppMenuToolbarToggle[];
  /**
   * Plugin-runtime menu items appended to their target section (see `pluginMenuModel`). Absent/empty
   * for the pure core menu, so the native-sync test's base model is unaffected.
   */
  pluginMenuItems?: readonly PluginAppMenuItem[];
  /** The user's custom keys for the shortcut set; they relabel the accelerators they change. */
  keybindingOverrides?: ShortcutOverrides;
  /**
   * Commands this build cannot run for the whole session (`sessionUnavailableCommandIds`). Their
   * items are left out, as the native menu leaves them out, rather than shown disabled.
   */
  unavailableCommandIds?: ReadonlySet<string>;
}

/** Prefix of the dynamic toolset-toggle command ids (see toolset-registry `createToolsetToggleCommandId`). */
export const TOOLSET_TOGGLE_COMMAND_PREFIX = "view.toolset.toggle.";

/** Opens the core-owned manager for the bundled plugins available to this desktop build. */
export const PLUGIN_MANAGER_COMMAND_ID = "plugins.manage";
/** Core command opening the manager's cached update results. */
export const PLUGIN_UPDATES_COMMAND_ID = "plugins.showUpdates";

export function pluginUpdatesAvailableMenuItem(count: number): PluginAppMenuItem[] {
  if (!Number.isInteger(count) || count <= 0) return [];
  return [{
    location: "plugins",
    command: {
      kind: "command", id: PLUGIN_UPDATES_COMMAND_ID, commandId: PLUGIN_UPDATES_COMMAND_ID,
      label: `Plugin Updates Available (${count})…`, enabled: true, coreRouted: true
    }
  }];
}

/**
 * Format a canonical accelerator ("Shift+Cmd+S") as mac glyphs ("⇧⌘S"). Authoring order should
 * follow the mac convention (⌃⌥⇧⌘ then key). Kept pure (no `navigator`) so the model is
 * deterministic under SSR/tests; the app is mac-first, matching the native `CmdOrCtrl` accelerators.
 */
export function formatMenuShortcut(
  accelerator: string | undefined,
  platform: ShortcutPlatform = "macos"
): string | undefined {
  return formatShortcutLabel(accelerator, platform);
}

function command(
  commandId: string,
  label: string,
  options: {
    accelerator?: string;
    enabled?: boolean;
    checked?: boolean;
    nativePredefined?: boolean;
    id?: string;
  } = {}
): AppMenuCommand {
  return {
    kind: "command",
    id: options.id ?? commandId,
    commandId,
    label,
    shortcut: formatMenuShortcut(options.accelerator, detectShortcutPlatform()),
    accelerator: options.accelerator,
    enabled: options.enabled ?? true,
    checked: options.checked,
    nativePredefined: options.nativePredefined
  };
}

let separatorSeq = 0;
function separator(): AppMenuSeparator {
  separatorSeq += 1;
  return { kind: "separator", id: `sep-${separatorSeq}` };
}

// Paper-size items mirror `create_page_setup_menu` in lib.rs (order matches MinimalPageSizePresetIds).
const PAPER_SIZE_ITEMS: readonly { presetId: string; label: string }[] = [
  { presetId: "letter", label: "US Letter" },
  { presetId: "legal", label: "US Legal" },
  { presetId: "a4", label: "A4" },
  { presetId: "a3", label: "A3" },
  { presetId: "a2", label: "A2" },
  { presetId: "a1", label: "A1" },
  { presetId: "a0", label: "A0" },
  { presetId: "a5", label: "A5" }
];

function buildPageSetupSubmenu(): AppMenuSubmenu {
  const paperSizeItems: AppMenuItem[] = [
    ...PAPER_SIZE_ITEMS.slice(0, 2).map((entry) => command(`page.setSize.${entry.presetId}`, entry.label)),
    separator(),
    ...PAPER_SIZE_ITEMS.slice(2).map((entry) => command(`page.setSize.${entry.presetId}`, entry.label)),
    separator(),
    command("page.setSizeCustom", "Custom Size…")
  ];

  return {
    kind: "submenu",
    id: "file.pageSetup",
    label: "Page Setup",
    items: [
      { kind: "submenu", id: "file.pageSetup.paperSize", label: "Paper Size", items: paperSizeItems },
      {
        kind: "submenu",
        id: "file.pageSetup.orientation",
        label: "Orientation",
        items: [
          command("page.setOrientation.portrait", "Portrait"),
          command("page.setOrientation.landscape", "Landscape")
        ]
      }
    ]
  };
}

/**
 * Build the full web menu model for the current app state. Pure and side-effect free so it can be
 * memoised in the component and asserted directly in tests.
 */
export function buildAppMenuModel(context: AppMenuContext): AppMenuSection[] {
  separatorSeq = 0;
  const platform = context.platform ?? detectShortcutPlatform();
  const preferences = preferencesMenuPlacement(platform);

  const toolbarsSubmenu: AppMenuSubmenu = {
    kind: "submenu",
    id: "view.toolbars",
    label: "Toolbars",
    items: context.toolbars.map((toggle) =>
      command(toggle.commandId, toggle.title, { checked: toggle.checked, id: toggle.id })
    )
  };

  const sections: AppMenuSection[] = [
    {
      id: "file",
      label: "File",
      items: [
        command("document.new", "New", { accelerator: "Cmd+N" }),
        command("document.open", "Open…", { accelerator: "Cmd+O" }),
        command("document.save", "Save", { accelerator: "Cmd+S" }),
        command("document.saveAs", "Save As…", { accelerator: "Shift+Cmd+S" }),
        separator(),
        buildPageSetupSubmenu(),
        separator(),
        command("export.open", "Export…", { accelerator: "Ctrl+Cmd+E" }),
        ...(platform === "macos" ? [] : [separator(), command("view.togglePreferences", preferences.label, { accelerator: "Cmd+," })])
      ]
    },
    {
      id: "edit",
      label: "Edit",
      items: [
        // Routed, not OS-predefined: AppKit's undo: selector only reaches the webview's text undo
        // manager, never the document history. `editHistoryRouting.ts` sends a focused text field's
        // undo back to the field.
        command("edit.undo", "Undo", { accelerator: "Cmd+Z", enabled: context.canUndo }),
        command("edit.redo", "Redo", { accelerator: "Shift+Cmd+Z", enabled: context.canRedo }),
        separator(),
        command("clipboard.cut", "Cut", { accelerator: "Cmd+X", enabled: context.hasSelection, nativePredefined: true }),
        command("clipboard.copy", "Copy", { accelerator: "Cmd+C", enabled: context.hasSelection, nativePredefined: true }),
        {
          kind: "submenu",
          id: "edit.copyAs",
          label: "Copy As",
          items: [
            command("clipboard.copyAs.smiles", "SMILES", { accelerator: "Alt+Cmd+C" }),
            command("clipboard.copyAs.inchi", "InChI"),
            command("clipboard.copyAs.inchiKey", "InChI Key"),
            command("clipboard.copyAs.cdxml", "CDXML Text", { accelerator: "Cmd+D" }),
            command("clipboard.copyAs.mol", "MOL Text", { accelerator: "Alt+Cmd+O" }),
            command("clipboard.copyAs.molV2000", "MOL V2000 Text", { accelerator: "Alt+Shift+Cmd+O" }),
            command("clipboard.copyAs.svg", "SVG"),
            command("clipboard.copyAs.png", "PNG")
          ]
        },
        command("clipboard.paste", "Paste", { accelerator: "Cmd+V", nativePredefined: true }),
        command("edit.selectAll", "Select All", { accelerator: "Cmd+A" }),
        separator(),
        command("layout.group", "Group", { accelerator: "Cmd+G" }),
        command("layout.ungroup", "Ungroup", { accelerator: "Shift+Cmd+G" })
      ]
    },
    {
      id: "insert",
      label: "Insert",
      items: [command("table.insertDialog", "Table…"), command("template.insertDialog", "Templates…")]
    },
    {
      id: "view",
      label: "View",
      items: [
        // The toolbar zoom widget's own commands (`documentZoom.ts`); lib.rs `create_view_menu`.
        // Zoom In/Out show their classic keys (keybindingScheme.ts); Actual Size has none.
        command("view.zoomIn", "Zoom In", { accelerator: "Shift+Cmd+>" }),
        command("view.zoomOut", "Zoom Out", { accelerator: "Shift+Cmd+<" }),
        command(ACTUAL_SIZE_COMMAND_ID, "Actual Size"),
        separator(),
        command("view.toggleRulers", "Show Rulers", {
          accelerator: "Cmd+;",
          checked: context.rulersVisible
        }),
        command("view.toggleCrosshairs", "Show Crosshairs", {
          accelerator: "Alt+Cmd+X",
          checked: context.crosshairsVisible
        }),
        separator(),
        command("view.toggle3dDebugger", "3D Debugger"),
        separator(),
        toolbarsSubmenu,
        command("view.customizeToolbars", "Customize Toolbars…"),
        command("view.customizeMainToolbar", "Customize Main Toolbar…")
      ]
    },
    {
      id: "structure",
      label: "Structure",
      items: [
        command("structure.cleanup2d", "Clean up Structure 2D", { accelerator: "Shift+Cmd+K" }),
        ...(context.canConvertTextToAtomLabel === undefined ? [] : [
          command(convertTextToAtomLabelCommandId, "Convert Text to Atom Label", {
            enabled: context.canConvertTextToAtomLabel
          })
        ]),
        ...(context.canClearIsotope === undefined ? [] : [
          command("atom.clearIsotope", "Clear Isotope", { enabled: context.canClearIsotope })
        ]),
        ...(context.unavailableCommandIds?.has(structureInteractive3dCommandId) ? [] : [
          separator(),
          command(structureInteractive3dCommandId, "Interactive 3D Workspace…")
        ])
      ]
    },
    { id: "tools", label: "Tools", items: [] },
    {
      id: "analyze",
      label: "Analyze",
      items: [
        // NOT gated on a selection, and NOT titled differently from the native menu. `commands.ts`
        // states the rule — "a menu item that is greyed out reads as 'this feature is broken' rather
        // than 'select something first'" — and the window has its own empty state. This copy greyed it
        // out anyway, so in the browser build the open-the-window-anyway path was unreachable from the
        // menu while the same command worked from the palette and from the native macOS menu, which
        // hardcodes `true`. Two surfaces, two behaviours, one command id.
        command("analyze.molecularProperties", "Molecular Inspector…"),
        separator(),
        command("chemistry.validateSelection", "Validate Selected Structure", { enabled: context.hasSelectedMolecule })
      ]
    },
    {
      id: "plugins",
      label: PLUGINS_MENU_LABELS.menu,
      items: [
        command(PLUGIN_MANAGER_COMMAND_ID, PLUGINS_MENU_LABELS.manager),
        separator(),
        command(VIBE_CODE_STARTER_COMMAND_ID, PLUGINS_MENU_LABELS.vibeCode)
      ]
    },
    {
      id: "help",
      label: "Help",
      items: [
        command(SHOW_TOUR_COMMAND, TOUR_TITLE), command(REPORT_BUG_COMMAND_ID, "Report a Bug…"),
        ...(platform === "macos" ? [] : [separator(), command(aboutCommand.id, aboutCommand.title)])
      ]
    }
  ];

  if (platform === "macos") {
    sections.unshift({ id: "app", label: preferences.menu, items: [
      command(aboutCommand.id, aboutCommand.title),
      separator(),
      command("view.togglePreferences", preferences.label, { accelerator: "Cmd+," })
    ] });
  }
  for (const item of flattenAppMenuCommands(sections)) {
    const keys = context.keybindingOverrides?.commands?.[item.commandId];
    if (keys) item.accelerator = keys[0];
    item.shortcut = formatMenuShortcut(item.accelerator, platform);
  }
  // Presets are core styles; keep the contributed block separated from them.
  appendPluginMenuItems(sections, nativeStylePresetMenuItems());
  appendPluginMenuItems(sections, [
    ...structureSearchMenuItems(
      context.structureSearchEnabled ?? STRUCTURE_SEARCH_DEFAULT_ENABLED,
      context.hasSearchableStructure ?? context.hasSelectedMolecule
    ),
    ...pluginUpdatesAvailableMenuItem(context.availablePluginUpdateCount ?? 0),
    ...(context.pluginMenuItems ?? [])
  ]);

  return sections;
}

/** Shared dynamic native/web items: the preference controls visibility, selection controls enablement. */
export function structureSearchMenuItems(enabled: boolean, searchable: boolean): PluginAppMenuItem[] {
  if (!enabled) return [];
  return structureSearchCommands(enabled, searchable).map(spec => ({
    location: "tools",
    command: { kind: "command", id: spec.id, commandId: spec.id, label: spec.title,
      enabled: spec.enabled !== false, coreRouted: true }
  }));
}

const SECTION_LABELS: Readonly<Record<string, string>> = {
  file: "File",
  edit: "Edit",
  view: "View",
  structure: "Structure",
  tools: "Tools",
  analyze: "Analyze",
  plugins: "Plugins",
  help: "Help"
};

function sectionLabelFor(location: string): string {
  return SECTION_LABELS[location] ?? location.charAt(0).toUpperCase() + location.slice(1);
}

/**
 * Append plugin-runtime items to their target sections. A single separator divides existing core
 * items from the plugin block; a location with no core section (e.g. "plugins") gets a new trailing
 * section. No-op when there are no plugin items, keeping the pure core menu identical.
 */
function appendPluginMenuItems(sections: AppMenuSection[], items: readonly PluginAppMenuItem[]): void {
  const appendedLocations = new Set<string>();
  for (const { location, command: pluginCommand } of items) {
    let section = sections.find((candidate) => candidate.id === location);
    if (!section) {
      section = { id: location, label: sectionLabelFor(location), items: [] };
      sections.push(section);
    }

    if (section.items.length > 0 && !appendedLocations.has(location)) {
      section.items.push(separator());
    }
    appendedLocations.add(location);
    section.items.push(pluginCommand.coreRouted ? pluginCommand : { ...pluginCommand, pluginContributed: true });
  }
}

/** Depth-first list of every command item in a menu model (skips submenus' own headers + separators). */
export function flattenAppMenuCommands(sections: readonly AppMenuSection[]): AppMenuCommand[] {
  const out: AppMenuCommand[] = [];
  const walk = (items: readonly AppMenuItem[]): void => {
    for (const item of items) {
      if (item.kind === "command") {
        out.push(item);
      } else if (item.kind === "submenu") {
        walk(item.items);
      }
    }
  };
  sections.forEach((section) => walk(section.items));
  return out;
}

/**
 * The command ids the web menu expects the native menu to route (`MENU_COMMAND_IDS` in lib.rs):
 * every command item except the OS-predefined ones and the dynamic toolset toggles. `appMenu.test.ts`
 * asserts this set equals the one parsed from `lib.rs`, catching drift in either direction.
 */
export function nativeRoutedCommandIds(sections: readonly AppMenuSection[]): string[] {
  return flattenAppMenuCommands(sections)
    .filter(
      (item) =>
        !item.nativePredefined &&
        !item.pluginContributed &&
        !item.coreRouted &&
        !item.commandId.startsWith(TOOLSET_TOGGLE_COMMAND_PREFIX)
    )
    .map((item) => item.commandId);
}
