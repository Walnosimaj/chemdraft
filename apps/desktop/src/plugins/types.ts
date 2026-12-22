import type {
  PluginCanvasOverlayContribution,
  PluginLinkedFigureBond,
  PluginLinkedFigureStructure,
  PluginPanelReport
} from "@chemdraft/plugin-api";

/**
 * A `linkedFigure` bond as the host draws it. `dative` is host-only: the app sets it when it puts a
 * report's structure back on the drawn positions (reportStructureGeometry.ts) and the bond was drawn
 * as a dative (coordination) bond, which a V2000 molfile hands to a plugin as plain single.
 */
export interface HostLinkedFigureBond extends PluginLinkedFigureBond {
  dative?: boolean;
}

/** A `linkedFigure` structure whose bonds may carry the host-only dative flag. */
export interface HostLinkedFigureStructure extends PluginLinkedFigureStructure {
  bonds: HostLinkedFigureBond[];
}

/**
 * Desktop-owned view state for a contributed panel. Plugins never provide UI components; they push a
 * declarative {@link PluginPanelReport}, and the desktop renders it. `title` and `commandId` are
 * resolved from the plugin's manifest panel contribution so the desktop can draw chrome (heading,
 * "Run again") without the plugin describing chrome.
 */
export interface OpenPluginPanel {
  pluginId: string;
  panelId: string;
  title: string;
  preferredWindowSize?: { width: number; height: number };
  report: PluginPanelReport;
  /** From the panel contribution; enables a host-rendered "Run again" action when present. */
  commandId?: string;
  openedAt: string;
}

/** A controlled runtime diagnostic (e.g. a report for an unknown panel) surfaced instead of crashing. */
export interface PluginDiagnostic {
  code: string;
  message: string;
  at: string;
}

/** A declarative overlay paired with its owning plugin. Statuses are keyed by overlay id. */
export interface RegisteredCanvasOverlay {
  pluginId: string;
  overlay: PluginCanvasOverlayContribution;
}
