import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  annotationBondLines,
  annotationLabelBoxesOverlap,
  estimateAnnotationTextWidth,
  layoutAtomAnnotationLabels,
  routeAtomAnnotationLeaders,
  type AnnotationLabelBox
} from "@chemdraft/layout-engine";

import type {
  PluginLinkedFigurePeak,
  PluginLinkedFigureSpectrum
} from "@chemdraft/plugin-api";

import type { HostLinkedFigureStructure } from "./types";

import {
  copySpectrumToClipboard,
  exportSpectrumFigure,
  observeFrequencyMHz,
  saveTextFile,
  spectrumComparisonLabels,
  spectrumPeaksForMode,
  spectrumToJcampDx,
  standaloneSpectrumSvg,
  type DisplaySpectrumPeak,
  type SaveTextFileResult,
  type SpectrumFigureFormat,
  type SpectrumComparisonMode
} from "./spectrumExport";
import { isDesktopRuntime } from "../window-manager";
import { listenCurrentWindowEvent } from "../window-manager/tauriEvents";
import { listenPanelDeactivation } from "./pluginPanelInputFocus";

const fullSizeRestorers = new Set<() => Promise<void>>();

/** The panel must restore its remembered frame before notifying the owner or hiding. */
export async function restoreLinkedFigureWindowFrame(): Promise<void> {
  await Promise.all([...fullSizeRestorers].map((restore) => restore()));
}

/**
 * Core-owned interactive figure for the `linkedFigure` panel section (ADR-0015). The plugin ships
 * only data (peaks + chemistry-agnostic geometry); this component owns all rendering and interaction:
 * a zoom/pan spectrum and a 2D structure annotated with per-atom shifts, cross-highlighting on hover
 * (hover a peak → its atoms light up; hover an atom → its peak lights up). No plugin script runs.
 */
export interface LinkedFigureViewProps {
  spectrum: PluginLinkedFigureSpectrum;
  /** Plugin geometry; a bond the host flagged `dative` draws dashed. */
  structure?: HostLinkedFigureStructure;
  /** Initial rendering field (MHz). */
  defaultSpectrometerMHz?: number;
  /** Initial comparison display mode. */
  defaultComparisonMode?: SpectrumComparisonMode;
}

const SPECTRUM_W = 680;
const SPECTRUM_H = 240;
const MARGIN = { top: 18, right: 18, bottom: 30, left: 18 };
const PLOT_W = SPECTRUM_W - MARGIN.left - MARGIN.right;
const PLOT_H = SPECTRUM_H - MARGIN.top - MARGIN.bottom;
const BASE_Y = MARGIN.top + PLOT_H;

const STRUCT_W = 340;
const STRUCT_H = 260;
const PEAK_LABEL_FONT_SIZE = 13;

interface AtomShiftLabelPart {
  label: string;
  variant: "primary" | "alternative";
}

export function LinkedFigureView({
  spectrum,
  structure,
  defaultSpectrometerMHz = DEFAULT_SPECTROMETER_MHZ,
  defaultComparisonMode = "primary"
}: LinkedFigureViewProps) {
  const reversed = spectrum.reversed ?? true;
  const [protonFrequencyMHz, setProtonFrequencyMHz] = useState(
    Number.isFinite(defaultSpectrometerMHz) && defaultSpectrometerMHz > 0 ? defaultSpectrometerMHz : DEFAULT_SPECTROMETER_MHZ
  );
  const [comparisonMode, setComparisonMode] = useState<SpectrumComparisonMode>(defaultComparisonMode);
  const hasAlternative = spectrum.peaks.some((peak) => Number.isFinite(peak.alternativePpm));
  const supportsComparison = spectrum.comparison !== undefined || hasAlternative;
  const effectiveComparisonMode: SpectrumComparisonMode = hasAlternative ? comparisonMode : "primary";
  const comparison = spectrumComparisonLabels(spectrum);
  const alternativeSuffix = comparison.alternativeMarker ?? ` (${comparison.alternativeLabel})`;
  const effectiveDomain = useMemo(() => effectiveSpectrumDomain(spectrum), [spectrum]);
  const domainSpan = Math.max(1e-6, effectiveDomain.max - effectiveDomain.min);
  const observeMHz = observeFrequencyMHz(spectrum.nucleus, protonFrequencyMHz);
  const renderPeaks = useMemo(
    () => spectrumPeaksForMode(spectrum.peaks, effectiveComparisonMode)
      .filter((peak) => Number.isFinite(peak.ppm) && Number.isFinite(peak.intensity)),
    [spectrum.peaks, effectiveComparisonMode]
  );
  const spectrumIdentity = useMemo(() => spectrumViewportIdentity(spectrum), [spectrum]);

  const [view, setView] = useState(effectiveDomain);
  const [viewSpectrumIdentity, setViewSpectrumIdentity] = useState(spectrumIdentity);
  const [hoverPeakId, setHoverPeakId] = useState<string | null>(null);
  const [hoverAtomIndex, setHoverAtomIndex] = useState<number | null>(null);
  const spectrumRef = useRef<SVGSVGElement | null>(null);
  const [showFull, setShowFull] = useState(false);
  const [fullSizeBusy, setFullSizeBusy] = useState(false);
  const [fullSizeNotice, setFullSizeNotice] = useState<string | null>(null);
  const fullSizeTaskRef = useRef<Promise<void>>(Promise.resolve());
  const fullSizeListenerRef = useRef<Promise<void>>(Promise.resolve());
  const fullSizeEventRevisionRef = useRef(0);
  const fullSizeButtonRef = useRef<HTMLButtonElement | null>(null);
  const fullSizeWasOpenRef = useRef(false);
  const dragRef = useRef<number | null>(null);
  const pendingPanPixelsRef = useRef(0);
  const panFrameRef = useRef<number | null>(null);

  // Reset for a genuinely different spectrum even when it happens to use the same domain. An
  // identical re-run has the same value fingerprint and intentionally preserves the user's zoom.
  // This render-time state adjustment prevents a one-frame flash through the previous viewport.
  if (viewSpectrumIdentity !== spectrumIdentity) {
    setViewSpectrumIdentity(spectrumIdentity);
    setView(effectiveDomain);
    const nextComparisonMode = hasAlternative ? defaultComparisonMode : "primary";
    if (comparisonMode !== nextComparisonMode) setComparisonMode(nextComparisonMode);
  }

  // Cross-highlight maps: which peaks reference each atom, and which shift labels an atom carries.
  const atomToPeakIds = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const peak of spectrum.peaks) {
      for (const atom of peak.atomIndices) {
        const list = map.get(atom) ?? [];
        list.push(peak.id);
        map.set(atom, list);
      }
    }
    return map;
  }, [spectrum.peaks]);

  const atomShift = useMemo(() => {
    const map = new Map<number, AtomShiftLabelPart[]>();
    for (const peak of renderPeaks) {
      const label = peak.variant === "alternative" ? `${peak.label}${alternativeSuffix}` : peak.label;
      for (const atom of peak.atomIndices) {
        const labels = map.get(atom) ?? [];
        labels.push({ label, variant: peak.variant });
        map.set(atom, labels);
      }
    }
    return map;
  }, [alternativeSuffix, renderPeaks]);

  const activePeakIds = useMemo(() => {
    const set = new Set<string>();
    if (hoverPeakId) set.add(hoverPeakId);
    if (hoverAtomIndex !== null) {
      for (const id of atomToPeakIds.get(hoverAtomIndex) ?? []) set.add(id);
    }
    return set;
  }, [hoverPeakId, hoverAtomIndex, atomToPeakIds]);

  const activeAtoms = useMemo(() => {
    const set = new Set<number>();
    if (hoverAtomIndex !== null) set.add(hoverAtomIndex);
    if (hoverPeakId) {
      const peak = spectrum.peaks.find((candidate) => candidate.id === hoverPeakId);
      for (const atom of peak?.atomIndices ?? []) set.add(atom);
    }
    return set;
  }, [hoverPeakId, hoverAtomIndex, spectrum.peaks]);

  const xOf = (ppm: number): number => {
    const frac = (ppm - view.min) / (view.max - view.min || 1);
    return MARGIN.left + (reversed ? 1 - frac : frac) * PLOT_W;
  };

  // ---- zoom / pan (viewport is a ppm window; the SVG viewBox is fixed) ------------------------
  const zoomAround = (svgX: number, deltaY: number): void => {
    setView((prev) => {
      const span = prev.max - prev.min;
      const minSpan = Math.max(0.05, domainSpan / 800);
      const nextSpan = clamp(span * Math.exp(deltaY * 0.0015), minSpan, domainSpan);
      const t = clamp((svgX - MARGIN.left) / PLOT_W, 0, 1);
      const cursorPpm = prev.min + (reversed ? 1 - t : t) * span;
      const rel = (cursorPpm - prev.min) / (span || 1);
      const min = cursorPpm - rel * nextSpan;
      return clampWindow(min, min + nextSpan, effectiveDomain);
    });
  };

  const zoomByButton = (direction: "in" | "out"): void =>
    zoomAround(MARGIN.left + PLOT_W / 2, direction === "in" ? -120 : 120);

  // Pan the viewport by `dx` pixels (in SPECTRUM_W space); shared by drag and horizontal scroll.
  const panByPixels = (dx: number): void => {
    setView((prev) => {
      const span = prev.max - prev.min;
      const shift = (span / PLOT_W) * dx * (reversed ? 1 : -1);
      return clampWindow(prev.min + shift, prev.max + shift, effectiveDomain);
    });
  };

  // Pointer events can arrive substantially faster than a display refresh. Coalesce their pixel
  // deltas so the expensive envelope resampling happens no more than once per animation frame.
  const schedulePanByPixels = (dx: number): void => {
    pendingPanPixelsRef.current += dx;
    if (panFrameRef.current !== null) return;
    const applyPendingPan = (): void => {
      panFrameRef.current = null;
      const pending = pendingPanPixelsRef.current;
      pendingPanPixelsRef.current = 0;
      if (pending !== 0) panByPixels(pending);
    };
    if (typeof window.requestAnimationFrame === "function") {
      panFrameRef.current = window.requestAnimationFrame(applyPendingPan);
    } else {
      applyPendingPan();
    }
  };

  useEffect(
    () => () => {
      if (panFrameRef.current !== null && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(panFrameRef.current);
      }
    },
    []
  );

  useEffect(() => {
    const svg = spectrumRef.current;
    if (!svg) return undefined;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      // A two-finger horizontal swipe (deltaX dominant) pans left/right; vertical scroll/pinch zooms.
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        panByPixels((-event.deltaX / rect.width) * SPECTRUM_W);
      } else {
        zoomAround(((event.clientX - rect.left) / rect.width) * SPECTRUM_W, event.deltaY);
      }
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reversed, domainSpan, effectiveDomain.min, effectiveDomain.max, showFull]);

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    dragRef.current = event.clientX;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (dragRef.current === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const dx = ((event.clientX - dragRef.current) / rect.width) * SPECTRUM_W;
    dragRef.current = event.clientX;
    schedulePanByPixels(dx);
  };
  const endDrag = (): void => {
    dragRef.current = null;
  };

  const [copied, setCopied] = useState(false);
  const [exportStatus, setExportStatus] = useState<SaveTextFileResult | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportMenuIndex, setExportMenuIndex] = useState(0);
  const exportMenuId = useId();
  const exportButtonRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const exportWasBusyRef = useRef(false);
  const copiedTimerRef = useRef<number | null>(null);
  const exportStatusTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
      if (exportStatusTimerRef.current !== null) {
        window.clearTimeout(exportStatusTimerRef.current);
        exportStatusTimerRef.current = null;
      }
    };
  }, []);
  useEffect(() => {
    if (!exportBusy && exportWasBusyRef.current) exportButtonRef.current?.focus();
    exportWasBusyRef.current = exportBusy;
  }, [exportBusy]);
  const onCopy = (): void => {
    const svg = spectrumRef.current;
    if (!svg) return;
    // Copy PNG and SVG image flavors for document and vector editors.
    void copySpectrumToClipboard(
      standaloneSpectrumSvg(
        svg,
        comparison.alternativeLabel,
        supportsComparison ? comparison.primaryLabel : undefined,
        spectrum.peaks
      )
    ).then((result) => {
      if (!mountedRef.current) return;
      if (result !== "none") {
        setCopied(true);
        if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = window.setTimeout(() => {
          copiedTimerRef.current = null;
          setCopied(false);
        }, 1400);
      }
    });
  };
  const onExport = async (format: SpectrumFigureFormat | "jdx"): Promise<void> => {
    if (exportBusy) return;
    setExportMenuOpen(false);
    setExportBusy(true);
    setExportStatus(null);
    try {
      const svg = spectrumRef.current;
      const result = format === "jdx"
        ? await saveTextFile(`predicted-${spectrum.nucleus}-nmr.jdx`, spectrumToJcampDx(spectrum, {
            title: `Predicted ${formatNucleus(spectrum.nucleus)} NMR`,
            protonFrequencyMHz,
            comparisonMode: effectiveComparisonMode
          }), {
            title: "Export spectrum (JCAMP-DX)",
            formatLabel: "JCAMP-DX",
            extensions: ["jdx", "dx"],
            mimeType: "chemical/x-jcamp-dx"
          })
        : svg ? await exportSpectrumFigure(format, standaloneSpectrumSvg(
            svg, comparison.alternativeLabel, supportsComparison ? comparison.primaryLabel : undefined, spectrum.peaks
          ), spectrum.nucleus) : "failed";
      if (mountedRef.current) setExportStatus(result);
    } catch {
      if (mountedRef.current) setExportStatus("failed");
    } finally {
      if (mountedRef.current) {
        setExportBusy(false);
        if (exportStatusTimerRef.current !== null) window.clearTimeout(exportStatusTimerRef.current);
        exportStatusTimerRef.current = window.setTimeout(() => {
          exportStatusTimerRef.current = null;
          setExportStatus(null);
        }, 1800);
      }
    }
  };

  const restoreFrame = useCallback(async (): Promise<void> => {
    await fullSizeTaskRef.current;
    if (isDesktopRuntime()) {
      const { invoke } = await import("@tauri-apps/api/core");
      const status = await invoke<{ enabled: boolean }>("set_plugin_panel_full_size", {
        enabled: false, width: 0, height: 0
      });
      setShowFull(status.enabled);
    }
  }, []);
  const leaveFullSize = useCallback(async (): Promise<void> => {
    setFullSizeBusy(true);
    try {
      await restoreFrame();
      setShowFull(false);
      setFullSizeNotice(null);
    } catch {
      setFullSizeNotice("Could not restore the panel's previous size and position. Try leaving full size again.");
    } finally {
      setFullSizeBusy(false);
    }
  }, [restoreFrame]);

  const enterFullSize = (): void => {
    if (fullSizeBusy) return;
    setExportMenuOpen(false);
    setFullSizeNotice(null);
    setShowFull(true);
    if (!isDesktopRuntime()) return;
    setFullSizeBusy(true);
    fullSizeTaskRef.current = (async () => {
      try {
        await fullSizeListenerRef.current;
        const { invoke } = await import("@tauri-apps/api/core");
        const revision = fullSizeEventRevisionRef.current;
        const status = await invoke<{ enabled: boolean }>("set_plugin_panel_full_size", {
          enabled: true,
          width: (SPECTRUM_W + (structure ? STRUCT_W : 0)) * 2 + 32,
          height: Math.max(SPECTRUM_H, structure ? STRUCT_H : 0) * 2 + 180
        });
        if (revision === fullSizeEventRevisionRef.current) setShowFull(status.enabled);
      } catch {
        // Restricted/web hosts still get the whole panel rather than an inset modal box.
        setFullSizeNotice("Window enlargement is unavailable. The figure fills this panel.");
      } finally {
        setFullSizeBusy(false);
      }
    })();
  };

  useEffect(() => {
    if (!isDesktopRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    fullSizeListenerRef.current = listenCurrentWindowEvent<{ enabled: boolean }>("chemdraft://plugin-panel-full-size", ({ payload }) => {
      if (disposed) return;
      fullSizeEventRevisionRef.current++;
      if (!payload.enabled) {
        setShowFull(false);
        setExportMenuOpen(false);
        setFullSizeNotice(null);
      }
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error: unknown) => console.error("Could not observe panel full size:", error));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const restoreBeforeClose = async (): Promise<void> => {
      try {
        await restoreFrame();
      } catch (error) {
        setFullSizeNotice("Could not restore the panel's previous size and position. Try closing it again.");
        throw error;
      }
      setShowFull(false);
      setExportMenuOpen(false);
    };
    fullSizeRestorers.add(restoreBeforeClose);
    return () => {
      fullSizeRestorers.delete(restoreBeforeClose);
      void restoreFrame().catch(() => undefined);
    };
  }, [restoreFrame]);

  useEffect(() => {
    if (showFull || fullSizeWasOpenRef.current) fullSizeButtonRef.current?.focus();
    fullSizeWasOpenRef.current = showFull;
  }, [showFull, fullSizeBusy]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    exportMenuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && !exportMenuRef.current?.contains(event.target)
        && !exportButtonRef.current?.contains(event.target)) setExportMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    const unlisten = listenPanelDeactivation(() => setExportMenuOpen(false));
    return () => {
      unlisten();
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [exportMenuOpen]);

  useEffect(() => {
    if (!showFull && !exportMenuOpen) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (exportMenuOpen) {
        const items = [...exportMenuRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : event.key === "ArrowDown" || event.key === "ArrowRight" ? (index + 1) % items.length
          : event.key === "ArrowUp" || event.key === "ArrowLeft" ? (index < 0 ? items.length - 1
            : (index + items.length - 1) % items.length) : null;
        if (next !== null) {
          event.preventDefault();
          event.stopPropagation();
          setExportMenuIndex(next);
          items[next]?.focus();
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          (items[index] ?? items[exportMenuIndex])?.click();
          return;
        }
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (exportMenuOpen) {
        event.stopPropagation();
        setExportMenuOpen(false);
        exportButtonRef.current?.focus();
      } else {
        void leaveFullSize();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [showFull, exportMenuOpen, exportMenuIndex, leaveFullSize]);

  const ticks = useMemo(() => axisTicks(view.min, view.max), [view.min, view.max]);
  const zoomed = view.max - view.min < domainSpan - 1e-6;

  const layout = useMemo(
    () => (structure ? layoutStructure(structure, atomShift, spectrum.nucleus === "13C") : undefined),
    [structure, atomShift, spectrum.nucleus]
  );

  // ---- realistic (summed pseudo-Voigt) spectrum -----------------------------------------------
  const ppmPerPx = (view.max - view.min) / PLOT_W;
  const halfWidthPpm = Math.max(LINE_HALF_WIDTH_HZ / observeMHz, MIN_HALF_WIDTH_PX * ppmPerPx);
  // Oversample finely enough that a peak this sharp is caught (≈3 samples across its half-width), but no
  // finer than 1px so zoomed-in views stay cheap.
  const sampleStep = Math.max(0.25, Math.min(1, halfWidthPpm / ppmPerPx / 3));
  const renderPeakLayouts = useMemo(
    () =>
      renderPeaks.map((peak) => ({
        peak,
        lines: multipletLines(peak, observeMHz)
      })),
    [renderPeaks, observeMHz]
  );
  const spectrumLines = useMemo(
    () => {
      const lines = renderPeakLayouts.flatMap(({ peak, lines }) =>
        lines.map((line) => ({
          ppm: line.ppm,
          amp: Math.max(0.001, peak.intensity) * line.rel,
          peakId: peak.sourceId,
          style: curveStyleForPeak(peak)
        }))
      ).filter((line) => Number.isFinite(line.ppm) && Number.isFinite(line.amp));
      let maxAmplitude = 0;
      for (const line of lines) maxAmplitude = Math.max(maxAmplitude, line.amp);
      // A common scale cancels in normalization; avoid overflowing the sum of finite amplitudes.
      if (maxAmplitude > Number.MAX_VALUE / Math.max(1, lines.length)) {
        for (const line of lines) line.amp /= maxAmplitude;
      }
      return lines;
    },
    [renderPeakLayouts]
  );
  const envelope = useMemo(() => createSpectrumEnvelope(spectrumLines, halfWidthPpm), [spectrumLines, halfWidthPpm]);
  const sampled = useMemo(
    () => sampleStyledEnvelope(spectrumLines, view, reversed, halfWidthPpm, sampleStep, envelope),
    [spectrumLines, view.min, view.max, reversed, halfWidthPpm, sampleStep, envelope]
  );
  const hasVisibleLine = spectrumLines.some((line) => line.ppm >= view.min && line.ppm <= view.max);
  let offscreenScaleReference = 1e-9;
  for (const line of spectrumLines) offscreenScaleReference = Math.max(offscreenScaleReference, line.amp);
  const normalizationMax = hasVisibleLine ? sampled.max : offscreenScaleReference;
  const heightScale = (PLOT_H - SPECTRUM_TOP_PAD) / normalizationMax;
  const spectrumCurvePaths = useMemo(
    () => styledSpectrumPaths(sampled, heightScale),
    [sampled, heightScale]
  );
  const activeCurvePath = useMemo(() => {
    if (activePeakIds.size === 0) return "";
    const lines = spectrumLines.filter((line) => activePeakIds.has(line.peakId));
    const s = sampleEnvelope(lines, view, reversed, halfWidthPpm, sampleStep);
    return spectrumPathFrom(s.xs, s.totals, heightScale);
  }, [spectrumLines, activePeakIds, view.min, view.max, reversed, halfWidthPpm, sampleStep, heightScale]);
  // Label height comes from the true curve value at the peak's center ppm (independent of sampling).
  const apexHeights = new Map<number, number>();
  const apexHeight = (lines: readonly { ppm: number }[]): number => {
    let max = 0;
    for (const line of lines) {
      let height = apexHeights.get(line.ppm);
      if (height === undefined) {
        height = envelope(line.ppm).total * heightScale;
        apexHeights.set(line.ppm, height);
      }
      max = Math.max(max, height);
    }
    return max;
  };

  const peakLabels = placePeakLabels(renderPeakLayouts.flatMap(({ peak, lines }) => {
    const x = xOf(peak.ppm);
    if (x < MARGIN.left - 1 || x > MARGIN.left + PLOT_W + 1) return [];
    return [{
      key: peak.key,
      text: peak.variant === "alternative" ? `${peak.label}${alternativeSuffix}` : peak.label,
      x,
      apexY: BASE_Y - apexHeight(lines),
      intensity: peak.intensity,
      ppm: peak.ppm
    }];
  }));

  // Per-atom estimation quality uses the same tiers as the table (high→good, low/est→rough).
  const atomQuality = useMemo(() => {
    const map = new Map<number, "good" | "medium" | "rough">();
    for (const peak of spectrum.peaks) {
      const quality = peak.estimated
        ? "rough"
        : peak.confidence === "high"
          ? "good"
          : peak.confidence === "medium"
            ? "medium"
            : peak.confidence === "low"
              ? "rough"
              : undefined;
      if (!quality) continue;
      for (const atom of peak.atomIndices) map.set(atom, quality);
    }
    return map;
  }, [spectrum.peaks]);
  const hasQuality = atomQuality.size > 0;

  const figure = (
    <div className={`lf-root${showFull ? " is-fullscreen" : ""}`}>
      <div className="lf-toolbar">
        <span className="lf-axis-name">{formatNucleus(spectrum.nucleus)}</span>
        <div className="lf-toolbar-actions">
          <button type="button" className="lf-btn" aria-label="Zoom out" onClick={() => zoomByButton("out")}>
            −
          </button>
          <button type="button" className="lf-btn" aria-label="Zoom in" onClick={() => zoomByButton("in")}>
            +
          </button>
          <button
            type="button"
            className="lf-btn"
            disabled={!zoomed}
            title={zoomed ? "Show the whole spectrum" : "The whole spectrum is already visible"}
            onClick={() => setView(effectiveDomain)}
          >
            Reset
          </button>
          <span className="lf-toolbar-sep" aria-hidden="true" />
          <button
            type="button"
            className="lf-btn"
            onClick={onCopy}
            title="Copy the spectrum (image for Word/docs, SVG for vector editors)"
          >
            {copied ? "Copied" : "Copy"}
          </button>
          <button
            type="button"
            className="lf-btn"
            ref={exportButtonRef}
            aria-haspopup="menu"
            aria-expanded={exportMenuOpen}
            aria-controls={exportMenuOpen ? exportMenuId : undefined}
            disabled={exportBusy}
            onClick={() => {
              setExportMenuIndex(0);
              setExportMenuOpen((open) => !open);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                event.stopPropagation();
                setExportMenuIndex(0);
                setExportMenuOpen(true);
              }
            }}
            title={exportBusy ? "Saving the spectrum" : "Export spectrum as JCAMP-DX, PNG, SVG or PDF"}
          >
            {exportBusy ? "Exporting…" : exportStatus === "saved" ? "Exported"
              : exportStatus === "failed" ? "Export failed" : "Export"}
          </button>
          <button
            type="button"
            ref={fullSizeButtonRef}
            className={`lf-btn${showFull ? " lf-modal-close" : ""}`}
            onClick={() => showFull ? void leaveFullSize() : enterFullSize()}
            disabled={fullSizeBusy}
            title={fullSizeBusy ? "Updating the panel's size and position"
              : showFull ? "Restore the previous panel size and position" : "Open an enlarged spectrum"}
            aria-label={showFull ? "Close full-size spectrum" : undefined}
          >
            {showFull ? "Exit full size" : "Full size"}
          </button>
        </div>
      </div>

      {exportMenuOpen ? (
        <div
          id={exportMenuId}
          ref={exportMenuRef}
          className="lf-export-menu"
          role="menu"
          data-plugin-panel-input-menu="true"
          aria-label="Export spectrum"
          aria-orientation="horizontal"
        >
          {([["jdx", "JCAMP-DX (.jdx)"], ["png", "PNG"], ["svg", "SVG"], ["pdf", "PDF"]] as const).map(([format, label], index) => (
            <button
              key={format}
              type="button"
              className="lf-btn"
              role="menuitem"
              tabIndex={exportMenuIndex === index ? 0 : -1}
              onFocus={() => setExportMenuIndex(index)}
              style={exportMenuIndex === index ? {
                // Mouse-opened menus cannot rely on the webview's :focus-visible heuristic.
                outline: "2px solid var(--cd-accent)",
                outlineOffset: 2,
                background: "var(--cd-accent-soft)",
                color: "var(--cd-accent-text)"
              } : undefined}
              onClick={() => void onExport(format)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {exportStatus ? <span className="lf-status" role="status">{exportStatus === "saved" ? "Spectrum saved."
        : exportStatus === "cancelled" ? "Export canceled." : "Spectrum export failed."}</span> : null}
      {fullSizeNotice ? <span className="lf-status" role="status">{fullSizeNotice}</span> : null}

      <div className="lf-meta">
        {spectrum.solvent ? <span>Solvent: {spectrum.solvent}</span> : null}
        <label className="lf-meta-field">
          Proton-rated field
          <select
            className="lf-select"
            value={protonFrequencyMHz}
            onChange={(event) => setProtonFrequencyMHz(Number(event.target.value))}
            title="Instrument field stated at the proton frequency; linewidth and J spacing use the actual observed-nucleus frequency"
          >
            {SPECTROMETER_FIELDS_MHZ.map((mhz) => (
              <option key={mhz} value={mhz}>
                {mhz} MHz ¹H
              </option>
            ))}
          </select>
        </label>
        <span className="lf-observe-frequency">
          Observe {formatNucleus(spectrum.nucleus)}: {formatObserveFrequency(observeMHz)} MHz
        </span>
        {supportsComparison ? (
          <label className="lf-meta-field">
            Shift comparison
            <select
              className="lf-select"
              value={effectiveComparisonMode}
              disabled={!hasAlternative}
              onChange={(event) => setComparisonMode(event.target.value as SpectrumComparisonMode)}
              title={
                hasAlternative
                  ? `Selected peaks have an applicable ${comparison.alternativeLabel} comparison. Prefer the ${comparison.primaryLabel} prediction, or show both.`
                  : `No chemically applicable ${comparison.alternativeLabel} values are available for this spectrum.`
              }
            >
              {hasAlternative ? (
                <>
                  <option value="primary">Prefer {comparison.primaryLabel}</option>
                  <option value="both">
                    Show both
                    {comparison.alternativeMarker
                      ? ` (${comparison.alternativeMarker} = ${comparison.alternativeLabel})`
                      : ` (${comparison.alternativeLabel})`}
                  </option>
                </>
              ) : (
                <option value="primary">
                  {comparison.primaryLabel} only — {comparison.alternativeLabel} not applicable
                </option>
              )}
            </select>
          </label>
        ) : null}
      </div>

      <div className="lf-figures">
        <svg
          ref={spectrumRef}
          className="lf-spectrum"
          viewBox={`0 0 ${SPECTRUM_W} ${SPECTRUM_H}`}
          data-observe-frequency-mhz={formatObserveFrequency(observeMHz)}
          role="img"
          aria-label={`Predicted ${formatNucleus(spectrum.nucleus)} spectrum; scroll to zoom, drag to pan`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerLeave={endDrag}
        >
          <line className="lf-axis" x1={MARGIN.left} y1={BASE_Y} x2={MARGIN.left + PLOT_W} y2={BASE_Y} />
          <text className="lf-spectrum-note" x={MARGIN.left} y={11}>
            Height = predicted equivalent nuclei (not experimental integration)
            {renderPeaks.some((peak) => peak.estimated) ? " · gray dashed = rule-estimated" : ""}
            {effectiveComparisonMode === "both" && hasAlternative
              ? ` · dashed orange = ${comparison.alternativeLabel}`
              : ""}
          </text>
          {ticks.map((tick) => {
            const x = xOf(tick);
            if (x < MARGIN.left - 1 || x > MARGIN.left + PLOT_W + 1) return null;
            return (
              <g key={`t${tick}`}>
                <line className="lf-tick" x1={x} y1={BASE_Y} x2={x} y2={BASE_Y + 4} />
                <text className="lf-tick-label" x={x} y={BASE_Y + 12} style={{ fontSize: 11 }} textAnchor="middle">
                  {tick}
                </text>
              </g>
            );
          })}
          {/* Curve layers share one normalization but retain provenance styling. */}
          {spectrumCurvePaths.map(({ key, style, d }) => (
            <path key={key} className={curveClassName(style)} d={d} />
          ))}
          {activeCurvePath ? <path className="lf-curve is-active" d={activeCurvePath} /> : null}
          {renderPeakLayouts.map(({ peak, lines }) => {
            const label = peakLabels.get(peak.key);
            if (!label) return null;
            const apexY = BASE_Y - apexHeight(lines);
            return <line key={peak.key} className="lf-label-leader"
              x1={xOf(peak.ppm)} y1={apexY} x2={label.x + label.width / 2}
              y2={apexY < label.y ? label.y : label.y + label.height}
              stroke="#8a8f98" strokeWidth={0.6} pointerEvents="none" />;
          })}
          {renderPeakLayouts.map(({ peak, lines }) => {
            const centerX = xOf(peak.ppm);
            if (centerX < MARGIN.left - 1 || centerX > MARGIN.left + PLOT_W + 1) return null;
            const active = activePeakIds.has(peak.sourceId);
            // Confidence never restyles the spectrum trace; it reads from the structure labels and
            // table instead (user direction, ADR-0025). Rule estimates stay visually distinct.
            const peakClass = `lf-peak${active ? " is-active" : ""}${peak.estimated ? " is-estimated" : ""}`;
            const labelClass = `lf-peak-label${peak.estimated ? " is-estimated" : ""}${peak.variant === "alternative" ? " is-alternative" : ""}`;
            let minX = centerX;
            let maxX = centerX;
            for (const line of lines) {
              const x = xOf(line.ppm);
              if (!Number.isFinite(x)) continue;
              minX = Math.min(minX, x);
              maxX = Math.max(maxX, x);
            }
            const label = peakLabels.get(peak.key);
            const text = peak.variant === "alternative" ? `${peak.label}${alternativeSuffix}` : peak.label;
            return (
              <g
                key={peak.key}
                className={peakClass}
                data-peak-id={peak.key}
                data-variant={peak.variant}
                data-line-count={lines.length}
                tabIndex={0}
                aria-label={`${text} ppm`}
                onFocus={() => setHoverPeakId(peak.sourceId)}
                onBlur={() => setHoverPeakId(null)}
                onMouseEnter={() => setHoverPeakId(peak.sourceId)}
                onMouseLeave={() => setHoverPeakId(null)}
              >
                {label ? (
                  <>
                    <rect className="lf-label-background" x={label.x} y={label.y}
                      width={label.width} height={label.height} fill="#fff" pointerEvents="none" />
                    <text
                      className={labelClass} x={label.x + label.width / 2}
                      y={label.y + PEAK_LABEL_FONT_SIZE}
                      style={{ fontSize: PEAK_LABEL_FONT_SIZE }} textAnchor="middle"
                    >
                      {text}
                    </text>
                  </>
                ) : null}
                {/* Wider transparent hit area covering the whole multiplet, so it is easy to hover. */}
                <rect className="lf-hit" x={round(minX - 6)} y={MARGIN.top} width={round(maxX - minX + 12)} height={PLOT_H} />
              </g>
            );
          })}
          <text className="lf-axis-caption" x={MARGIN.left + PLOT_W / 2} y={SPECTRUM_H - 3} style={{ fontSize: 11 }} textAnchor="middle">
            δ (ppm){reversed ? " · high → low" : ""}
          </text>
        </svg>

        {layout ? (
          <svg className="lf-structure" viewBox={layout.viewBox} role="img" aria-label="Predicted structure with shifts">
            {layout.leaders.map((leader) => (
              <polyline key={leader.index} className="lf-label-leader"
                points={leader.points.map(point => `${point.x},${point.y}`).join(" ")}
                fill="none" stroke="#8a8f98" strokeWidth={0.6} pointerEvents="none" />
            ))}
            {layout.bonds.map((bond, index) => (
              <g className={bond.dash ? "lf-bond is-dative" : "lf-bond"} key={`b${index}`}>
                {bond.lines.map((line, lineIndex) => (
                  <line key={lineIndex} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} strokeDasharray={bond.dash}
                    strokeDashoffset={bond.dashOffset} />
                ))}
              </g>
            ))}
            {layout.atoms.map((atom) => {
              const active = activeAtoms.has(atom.index);
              const shift = atomShift.get(atom.index);
              const annotation = layout.labelByIndex.get(atom.index);
              const isHetero = atom.element !== "C";
              return (
                <g
                  key={`a${atom.index}`}
                  className={active ? "lf-atom is-active" : "lf-atom"}
                  data-atom-index={atom.index}
                  onMouseEnter={() => setHoverAtomIndex(atom.index)}
                  onMouseLeave={() => setHoverAtomIndex(null)}
                >
                  {active ? <circle className="lf-atom-halo" cx={atom.sx} cy={atom.sy} r={12 * layout.fitScale} /> : null}
                  {isHetero ? (
                    <>
                      <circle className="lf-atom-bg" cx={atom.sx} cy={atom.sy} r={ATOM_BACKGROUND_RADIUS * layout.fitScale} />
                      <text className="lf-atom-label" x={atom.sx} y={atom.sy} style={{ fontSize: layout.atomFontSize }} textAnchor="middle" dominantBaseline="central">
                        {atom.element}
                      </text>
                    </>
                  ) : null}
                  {shift && annotation ? (
                    <>
                      <rect className="lf-label-background" x={annotation.x} y={annotation.y}
                        width={annotation.width} height={annotation.height} fill="#fff" pointerEvents="none" />
                      <text
                        className={`lf-shift-label${atomQuality.has(atom.index) ? ` is-${atomQuality.get(atom.index)}` : ""}`}
                        x={annotation.x}
                        y={annotation.y + layout.labelFontSize}
                        style={{ fontSize: layout.labelFontSize, fontFamily: "Arial, Helvetica, sans-serif" }}
                        textLength={annotation.width}
                        lengthAdjust="spacingAndGlyphs"
                        textAnchor="start"
                      >
                        {shift.map((part, index) => (
                          <tspan
                            key={`${part.variant}-${part.label}-${index}`}
                            className={part.variant === "alternative" ? "lf-shift-alternative" : undefined}
                          >
                            {index > 0 ? " / " : ""}
                            {part.label}
                          </tspan>
                        ))}
                      </text>
                    </>
                  ) : null}
                  {/* Transparent hover target covering the vertex. */}
                  <circle className="lf-hit" cx={atom.sx} cy={atom.sy} r={13 * layout.fitScale} />
                </g>
              );
            })}
          </svg>
        ) : null}
      </div>

      {hasQuality ? (
        <div className="lf-legend" aria-hidden="true">
          <span>
            Shift label color = {spectrum.comparison ? comparison.primaryLabel : "prediction"} confidence:
          </span>
          <span className="lf-legend-item is-good">good</span>
          <span className="lf-legend-item is-medium">medium</span>
          <span className="lf-legend-item is-rough">rough</span>
        </div>
      ) : null}
    </div>
  );

  if (!showFull) {
    return figure;
  }

  return createPortal(
    <div className="lf-modal" role="region" aria-label="Full-size spectrum"
      style={{ top: document.querySelector(".plugin-panel-window-title")?.getBoundingClientRect().bottom ?? 0 }}>
      {figure}
    </div>,
    document.body
  );
}

interface LaidOutAtom {
  index: number;
  element: string;
  sx: number;
  sy: number;
}
interface LaidOutBond {
  lines: { x1: number; y1: number; x2: number; y2: number }[];
  /** SVG dash pattern of a dative bond, drawn as one dashed line; undefined for any other bond. */
  dash?: string;
  /** Moves the dash pattern to start where the first atom's label background ends. */
  dashOffset?: number;
}

/** Radius at full scale of the opaque disc behind a heteroatom label; it covers the bond's end. */
const ATOM_BACKGROUND_RADIUS = 8;

/** Fit declarative structure geometry with the shared annotation layout. */
function layoutStructure(
  structure: HostLinkedFigureStructure,
  shifts: ReadonlyMap<number, AtomShiftLabelPart[]>,
  routeLeaders: boolean
) {
  const placement = layoutAtomAnnotationLabels({
    atoms: structure.atoms.map((atom) => ({
      ...atom,
      annotation: shifts.get(atom.index)?.map((part) => part.label).join(" / ")
    })),
    bonds: structure.bonds,
    width: STRUCT_W,
    height: STRUCT_H
  });
  const atoms: LaidOutAtom[] = placement.atoms.map((atom) => ({
    index: atom.index, element: atom.element, sx: atom.x, sy: atom.y
  }));
  const byIndex = new Map(atoms.map((atom) => [atom.index, atom]));
  const bonds: LaidOutBond[] = structure.bonds.flatMap((bond) => {
    const a = byIndex.get(bond.from);
    const b = byIndex.get(bond.to);
    if (!a || !b) return [];
    const lines = annotationBondLines({ x: a.sx, y: a.sy }, { x: b.sx, y: b.sy }, bond.dative ? 1 : bond.order, placement.fitScale);
    if (!bond.dative) return [{ lines }];
    const covered = (atom: LaidOutAtom) => atom.element === "C" ? 0 : ATOM_BACKGROUND_RADIUS * placement.fitScale;
    return [{ lines, ...dativeDash(lines[0], placement.fitScale, covered(a), covered(b)) }];
  });
  const labelByIndex = new Map(placement.labels.map((label) => [label.index, label]));
  const routedLeaders = routeLeaders ? routeAtomAnnotationLeaders({
    ...placement, bonds: structure.bonds, bondLines: bonds.flatMap(bond => bond.lines)
  }) : undefined;
  for (const leader of routedLeaders ?? []) Object.assign(labelByIndex.get(leader.index)!, leader.label);
  const leaders = routedLeaders ?? placement.labels.map(label => ({
    index: label.index,
    points: [
      { x: byIndex.get(label.index)!.sx, y: byIndex.get(label.index)!.sy },
      { x: label.leaderX, y: label.leaderY }
    ]
  }));
  // Relocated slots may extend past the original fit. Include them and all detours in the
  // SVG frame so a valid route never becomes invisible through viewport clipping.
  const extents = [
    { x: 0, y: 0 }, { x: STRUCT_W, y: STRUCT_H },
    ...leaders.flatMap(leader => leader.points),
    ...placement.labels.flatMap(label => [
      { x: label.x - 4, y: label.y - 4 }, { x: label.x + label.width + 4, y: label.y + label.height + 4 }
    ])
  ];
  const left = Math.min(...extents.map(p => p.x)), top = Math.min(...extents.map(p => p.y));
  const right = Math.max(...extents.map(p => p.x)), bottom = Math.max(...extents.map(p => p.y));
  return { ...placement, atoms, bonds, byIndex, labelByIndex, leaders, viewBox: `${left} ${top} ${right - left} ${bottom - top}` };
}

/**
 * A dative bond's dash pattern: scaled with the figure like the bond gaps (3 units at full scale),
 * and fitted to the part of the line left visible between the label backgrounds at its ends
 * (`start` and `end` long), starting at the first one's edge. At most a sixth of that part, and
 * never so long that two dashes do not fit, so even a short bond shows at least two.
 */
function dativeDash(line: { x1: number; y1: number; x2: number; y2: number } | undefined, fitScale: number,
  start: number, end: number): { dash: string; dashOffset?: number } {
  const length = line ? Math.hypot(line.x2 - line.x1, line.y2 - line.y1) : 0;
  const round = (value: number) => Math.round(value * 100) / 100;
  const visible = length - start - end;
  if (!(visible >= 0.1)) {
    // Nothing useful is visible: the whole line's pattern, as drawn without backgrounds.
    const dash = Math.max(0.3, Math.min(3 * fitScale, length / 6));
    return { dash: `${round(dash)} ${round(dash * 0.8)}` };
  }
  // Two dashes and the gap between them take 2.8 dashes.
  const dash = round(Math.max(Math.min(0.3, visible / 2.8), Math.min(3 * fitScale, visible / 6)));
  const gap = round(dash * 0.8);
  const period = dash + gap;
  return { dash: `${dash} ${gap}`, ...(start > 0 && { dashOffset: round((period - start % period) % period) }) };
}

/** Keep labels near their ppm and stagger vertically, reserving the honesty note and axis. */
function placePeakLabels(peaks: {
  key: string; text: string; x: number; apexY: number; intensity: number; ppm: number
}[]): Map<string, AnnotationLabelBox> {
  const placed = new Map<string, AnnotationLabelBox>();
  const sorted = [...peaks].sort((a, b) =>
    b.intensity - a.intensity || a.ppm - b.ppm || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
  const rows = Array.from({ length: 10 }, (_, index) => 18 + index * 18);
  const occupiedRows = rows.map(() => [] as AnnotationLabelBox[]);
  for (const peak of sorted) {
    const width = estimateAnnotationTextWidth(peak.text, PEAK_LABEL_FONT_SIZE);
    if (width > PLOT_W) continue;
    const desiredTop = peak.apexY - 6 - PEAK_LABEL_FONT_SIZE;
    const candidates = [...rows].sort((a, b) => Math.abs(a - desiredTop) - Math.abs(b - desiredTop) || a - b);
    for (const y of candidates) {
      const box = {
        x: clamp(peak.x - width / 2, MARGIN.left, SPECTRUM_W - MARGIN.right - width),
        y, width, height: PEAK_LABEL_FONT_SIZE * 1.25
      };
      const clearance = { ...box, x: box.x - 2, y: box.y - 1, width: width + 4, height: box.height + 2 };
      // Row spacing exceeds the label height plus clearance, so only this row can collide.
      const occupied = occupiedRows[rows.indexOf(y)];
      if (occupied.some((other) => annotationLabelBoxesOverlap(clearance, other))) continue;
      placed.set(peak.key, box);
      occupied.push(box);
      break;
    }
  }
  return placed;
}

/** Selectable rendering fields. J is field-independent in Hz; the field sets the ppm spacing (J/MHz). */
const SPECTROMETER_FIELDS_MHZ = [300, 400, 500, 600, 700, 800, 900, 1000] as const;
const DEFAULT_SPECTROMETER_MHZ = 300;
const MAX_MULTIPLET_LINES = 32;

// The trace is a summed line-profile envelope (not raw sticks) so it reads as an actual spectrum. The
// half-width must stay *narrower than a typical coupling* (7 Hz) or multiplets collapse into singlets:
// it is a physical ~0.9 Hz linewidth (ppm width = Hz / field) with only a small pixel floor, and the
// curve is oversampled (sub-pixel) so sharp peaks never fall between samples. The profile itself is a
// pseudo-Voigt — a Lorentzian core with a Gaussian-dominated base — because a pure Lorentzian's 1/(1+d²)
// tail leaves an identical wide flare at the base of every peak at this vertical scale.
const LINE_HALF_WIDTH_HZ = 0.9;
const MIN_HALF_WIDTH_PX = 0.5; // floor so a peak stays ≥ ~1px FWHM at full view without merging multiplets
const LORENTZIAN_FRACTION = 0.3; // pseudo-Voigt mix: 30% Lorentzian core, 70% Gaussian base
const SPECTRUM_TOP_PAD = 26; // headroom above the tallest peak for its label

type CurveStyle = "trusted" | "estimated" | "alternative";
const CURVE_STYLES: readonly CurveStyle[] = ["trusted", "estimated", "alternative"];

interface SpectrumLine {
  ppm: number;
  amp: number;
  peakId: string;
  style: CurveStyle;
}

function curveStyleForPeak(peak: DisplaySpectrumPeak): CurveStyle {
  if (peak.variant === "alternative") return "alternative";
  // Confidence deliberately does not restyle the trace (ADR-0025); only method provenance does.
  return peak.estimated ? "estimated" : "trusted";
}

function curveClassName(style: CurveStyle): string {
  if (style === "trusted") return "lf-curve";
  // Orange identifies the provider's alternative estimate and keeps it separate from the primary.
  if (style === "alternative") return "lf-curve is-alternative";
  return `lf-curve is-${style}`;
}

/** First-order multiplet line positions (ppm) + relative heights for a peak. Sub-pixel at full view;
 *  they spread apart as you zoom in. Falls back to a single line when the pattern is too dense. */

function multipletLines(
  peak: { ppm: number; couplings?: PluginLinkedFigurePeak["couplings"] },
  spectrometerMHz: number
): { ppm: number; rel: number }[] {
  if (!Number.isFinite(peak.ppm)) return [];
  const couplings = (peak.couplings ?? []).filter((coupling) =>
    Number.isFinite(coupling.jHz) && Number.isFinite(coupling.partnerCount)
  );
  const lineCount = couplings.reduce((n, coupling) => n * (coupling.partnerCount + 1), 1);
  if (couplings.length === 0 || lineCount > MAX_MULTIPLET_LINES) {
    return [{ ppm: peak.ppm, rel: 1 }];
  }
  let lines: { ppm: number; weight: number }[] = [{ ppm: peak.ppm, weight: 1 }];
  for (const coupling of couplings) {
    const offset = coupling.jHz / spectrometerMHz;
    const n = coupling.partnerCount;
    const next: { ppm: number; weight: number }[] = [];
    for (const line of lines) {
      for (let k = 0; k <= n; k += 1) {
        next.push({ ppm: line.ppm + (k - n / 2) * offset, weight: line.weight * binomial(n, k) });
      }
    }
    lines = next;
  }
  let maxWeight = 0;
  for (const line of lines) maxWeight = Math.max(maxWeight, line.weight);
  return lines.filter((line) => Number.isFinite(line.ppm)).map((line) => ({ ppm: line.ppm, rel: line.weight / maxWeight }));
}

function binomial(n: number, k: number): number {
  let result = 1;
  for (let i = 0; i < k; i += 1) {
    result = (result * (n - i)) / (i + 1);
  }
  return result;
}

/** Pseudo-Voigt line profile (normalized to 1 at d=0, 0.5 at d=±1): Lorentzian core, Gaussian base. */
function lineShape(d: number): number {
  const lorentzian = 1 / (1 + d * d);
  const gaussian = Math.exp(-Math.LN2 * d * d);
  return LORENTZIAN_FRACTION * lorentzian + (1 - LORENTZIAN_FRACTION) * gaussian;
}

interface EnvelopeHeight {
  total: number;
  byStyle: Record<CurveStyle, number>;
}

/** Index lines in ppm order, combining coincident lines into bins. Nearby sparse bins retain the
 * exact profile; narrow dense bins use its convergent series so clustered lines stay cheap too.
 * Distant bins use Lorentzian moments: unlike a cutoff, this preserves the long tails. At a
 * radius/distance <= 1/8, 20 moments leave less than double-precision rounding error; the Gaussian
 * beyond eight half-widths contributes less than 6e-20 of its amplitude. */
export function createSpectrumEnvelope(lines: readonly SpectrumLine[], halfWidthPpm: number): (ppm: number) => EnvelopeHeight {
  const finite = lines.filter((line) => Number.isFinite(line.ppm) && Number.isFinite(line.amp));
  const styles = CURVE_STYLES.filter((style) => finite.some((line) => line.style === style));
  const empty = (): EnvelopeHeight => ({ total: 0, byStyle: { trusted: 0, estimated: 0, alternative: 0 } });
  if (!Number.isFinite(halfWidthPpm) || halfWidthPpm <= 0) return empty;
  // Keep the original summation order for small figures, including their last rounding bit.
  if (finite.length <= 64) return (ppm) => {
    const result = empty();
    if (!Number.isFinite(ppm)) return result;
    for (const line of finite) {
      const height = line.amp * lineShape((ppm - line.ppm) / halfWidthPpm);
      result.total += height;
      result.byStyle[line.style] += height;
    }
    return result;
  };
  interface Bin {
    ppm: number;
    byStyle: Record<CurveStyle, number>;
  }
  interface Node {
    center: number;
    radius: number;
    moments: Record<CurveStyle, Float64Array>;
    start: number;
    end: number;
    children?: Node[];
  }
  const byPpm = new Map<number, Bin>();
  for (const line of finite) {
    let bin = byPpm.get(line.ppm);
    if (!bin) {
      bin = { ppm: line.ppm, byStyle: empty().byStyle };
      byPpm.set(line.ppm, bin);
    }
    bin.byStyle[line.style] += line.amp;
  }
  const bins = [...byPpm.values()].sort((a, b) => a.ppm - b.ppm);
  const momentCount = 20;
  const build = (start: number, end: number): Node => {
    const center = bins[start].ppm / 2 + bins[end - 1].ppm / 2;
    const radius = Math.max(center - bins[start].ppm, bins[end - 1].ppm - center);
    const moments = {
      trusted: new Float64Array(momentCount), estimated: new Float64Array(momentCount), alternative: new Float64Array(momentCount)
    };
    for (let index = start; index < end; index += 1) {
      const bin = bins[index];
      const offset = radius === 0 ? 0 : (bin.ppm - center) / radius;
      let power = 1;
      for (let degree = 0; degree < momentCount; degree += 1) {
        for (const style of styles) moments[style][degree] += bin.byStyle[style] * power;
        power *= offset;
      }
    }
    const node: Node = { center, radius, moments, start, end };
    if (end - start > 8 && radius > halfWidthPpm / 8) {
      const middle = Math.floor((start + end) / 2);
      node.children = [build(start, middle), build(middle, end)];
    }
    return node;
  };
  const root = build(0, bins.length);
  return (ppm) => {
    const result = empty();
    if (!Number.isFinite(ppm)) return result;
    const visit = (node: Node): void => {
      const distance = ppm - node.center;
      const far = Math.abs(distance) - node.radius > 8 * halfWidthPpm;
      if (node.radius <= halfWidthPpm / 8 || (far && node.radius <= Math.abs(distance) / 8)) {
        const d = distance / halfWidthPpm;
        const radius = node.radius / halfWidthPpm;
        const denominator = 1 + d * d;
        if (!Number.isFinite(denominator)) return;
        let real = d / denominator;
        let imaginary = -1 / denominator;
        const ratioReal = radius * real;
        const ratioImaginary = radius * imaginary;
        let gaussian = far ? 0 : Math.exp(-Math.LN2 * d * d);
        let previousGaussian = 0;
        const linear = 2 * Math.LN2 * d * radius;
        const quadratic = -2 * Math.LN2 * radius * radius;
        for (let degree = 0; degree < momentCount; degree += 1) {
          const profile = -LORENTZIAN_FRACTION * imaginary + (1 - LORENTZIAN_FRACTION) * gaussian;
          for (const style of styles) {
            result.byStyle[style] += profile * node.moments[style][degree];
          }
          const nextGaussian = (linear * gaussian + quadratic * previousGaussian) / (degree + 1);
          previousGaussian = gaussian;
          gaussian = nextGaussian;
          const nextReal = real * ratioReal - imaginary * ratioImaginary;
          imaginary = real * ratioImaginary + imaginary * ratioReal;
          real = nextReal;
        }
      } else if (node.children) {
        for (const child of node.children) visit(child);
      } else {
        for (let index = node.start; index < node.end; index += 1) {
          const bin = bins[index];
          const height = lineShape((ppm - bin.ppm) / halfWidthPpm);
          for (const style of styles) result.byStyle[style] += bin.byStyle[style] * height;
        }
      }
    };
    visit(root);
    for (const style of styles) result.total += result.byStyle[style];
    return result;
  };
}

/** Sample the summed line-profile envelope of `lines` across the plot at `step` px (sub-pixel so sharp
 *  peaks never fall between samples). Returns the pre-scale heights + their max, so the caller can
 *  normalize the tallest visible peak to fill the plot. */
function sampleEnvelope(
  lines: readonly { ppm: number; amp: number }[],
  view: { min: number; max: number },
  reversed: boolean,
  halfWidthPpm: number,
  step: number
): { xs: number[]; totals: number[]; max: number } {
  return sampleStyledEnvelope(lines.map((line) => ({ ...line, peakId: "", style: "trusted" })), view, reversed, halfWidthPpm, step);
}

interface StyledEnvelopeSample {
  xs: number[];
  totals: number[];
  max: number;
  byStyle: Record<CurveStyle, number[]>;
}

/** Sample all provenance styles in one traversal. This avoids repeating the line-profile work once
 * per curve layer while allowing rule-estimated and alternative traces to retain distinct styling. */
export function sampleStyledEnvelope(
  lines: readonly SpectrumLine[],
  view: { min: number; max: number },
  reversed: boolean,
  halfWidthPpm: number,
  step: number,
  envelope = createSpectrumEnvelope(lines, halfWidthPpm)
): StyledEnvelopeSample {
  const xs: number[] = [];
  const totals: number[] = [];
  const byStyle: Record<CurveStyle, number[]> = {
    trusted: [],
    estimated: [],
    alternative: []
  };
  if (![view.min, view.max, step].every(Number.isFinite) || step <= 0) return { xs, totals, max: 1e-9, byStyle };
  let max = 1e-9;
  const span = view.max - view.min || 1;
  for (let x = MARGIN.left; x <= MARGIN.left + PLOT_W + step; x += step) {
    const frac = (x - MARGIN.left) / PLOT_W;
    const ppm = view.min + (reversed ? 1 - frac : frac) * span;
    const { total, byStyle: styleTotals } = envelope(ppm);
    xs.push(x);
    totals.push(total);
    for (const style of CURVE_STYLES) byStyle[style].push(styleTotals[style]);
    if (total > max) max = total;
  }
  return { xs, totals, max, byStyle };
}

/** Keep the trace as the true summed envelope, but split it into contiguous provenance-styled
 * segments according to the dominant contribution at each sample. This mutes uncertain regions
 * without turning overlapping peaks into physically incorrect independent envelopes. */
function styledSpectrumPaths(
  sampled: StyledEnvelopeSample,
  heightScale: number
): { key: string; style: CurveStyle; d: string }[] {
  if (sampled.xs.length === 0) return [];
  const dominantStyleAt = (index: number): CurveStyle => {
    let dominant: CurveStyle = "trusted";
    let height = -1;
    for (const style of CURVE_STYLES) {
      if (sampled.byStyle[style][index] > height) {
        dominant = style;
        height = sampled.byStyle[style][index];
      }
    }
    return dominant;
  };

  const paths: { key: string; style: CurveStyle; d: string }[] = [];
  let style = dominantStyleAt(0);
  let start = 0;
  for (let index = 1; index < sampled.xs.length; index += 1) {
    const nextStyle = dominantStyleAt(index);
    if (nextStyle === style) continue;
    paths.push({
      key: `${style}-${paths.length}`,
      style,
      d: spectrumPathFrom(sampled.xs.slice(start, index + 1), sampled.totals.slice(start, index + 1), heightScale)
    });
    start = index;
    style = nextStyle;
  }
  paths.push({
    key: `${style}-${paths.length}`,
    style,
    d: spectrumPathFrom(sampled.xs.slice(start), sampled.totals.slice(start), heightScale)
  });
  return paths;
}

/** Build an SVG polyline `d` from sampled heights at a given value→pixel `scale`, along the baseline. */
function spectrumPathFrom(xs: readonly number[], totals: readonly number[], scale: number): string {
  let d = "";
  for (let i = 0; i < xs.length; i += 1) {
    d += `${i === 0 ? "M" : "L"}${round(xs[i])} ${round(BASE_Y - totals[i] * scale)}`;
  }
  return d;
}

function axisTicks(min: number, max: number): number[] {
  const step = niceStep((max - min) / 6);
  const ticks: number[] = [];
  if (![min, max, step].every(Number.isFinite) || step <= 0) return ticks;
  for (let tick = Math.ceil(min / step) * step; tick <= max + 1e-9; tick += step) {
    const rounded = Math.round(tick * 100) / 100;
    if (Number.isFinite(rounded)) ticks.push(rounded);
    if (tick + step === tick) break;
  }
  return ticks;
}

function niceStep(rough: number): number {
  const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1e-6))));
  return (
    [1, 2, 2.5, 5, 10].map((multiple) => multiple * magnitude).find((candidate) => candidate >= rough) ?? 10 * magnitude
  );
}

function clampWindow(min: number, max: number, domain: { min: number; max: number }): { min: number; max: number } {
  const span = max - min;
  if (min < domain.min) return { min: domain.min, max: domain.min + span };
  if (max > domain.max) return { min: domain.max - span, max: domain.max };
  return { min, max };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatNucleus(nucleus: string): string {
  if (nucleus === "13C") return "¹³C";
  if (nucleus === "1H") return "¹H";
  return nucleus;
}

function formatObserveFrequency(frequencyMHz: number): string {
  return Number.isInteger(frequencyMHz) ? String(frequencyMHz) : frequencyMHz.toFixed(2);
}

/** A schema-valid alternative can fall outside the plugin's suggested domain. Expand only the side
 * that needs it, with a small label-safe pad, so no selected peak is permanently culled. */
function effectiveSpectrumDomain(spectrum: PluginLinkedFigureSpectrum): { min: number; max: number } {
  const domainMin = Number.isFinite(spectrum.domain.min) ? spectrum.domain.min : 0;
  const domainMax = Number.isFinite(spectrum.domain.max) ? spectrum.domain.max : Math.max(1, domainMin + 1);
  let rawMin = domainMin;
  let rawMax = domainMax;
  for (const peak of spectrum.peaks) {
    for (const ppm of [peak.ppm, peak.alternativePpm]) {
      if (ppm === undefined || !Number.isFinite(ppm)) continue;
      rawMin = Math.min(rawMin, ppm);
      rawMax = Math.max(rawMax, ppm);
    }
  }
  const span = Math.max(1e-6, rawMax - rawMin);
  const pad = Math.max(0.01, span * 0.025);
  const min = rawMin < domainMin ? rawMin - pad : domainMin;
  const max = rawMax > domainMax ? rawMax + pad : domainMax;
  return Number.isFinite(min) && Number.isFinite(max) && Number.isFinite(max - min) && max > min
    ? { min, max } : { min: 0, max: 1 };
}

/** Value fingerprint used only for viewport continuity: identical reruns preserve zoom, while a new
 * prediction resets even if its nominal ppm bounds happen to match the previous one. */
function spectrumViewportIdentity(spectrum: PluginLinkedFigureSpectrum): string {
  return JSON.stringify([
    spectrum.nucleus,
    spectrum.domain.min,
    spectrum.domain.max,
    spectrum.reversed ?? true,
    spectrum.comparison,
    spectrum.peaks.map((peak) => [
      peak.id,
      peak.ppm,
      peak.alternativePpm,
      peak.intensity,
      peak.label,
      peak.atomIndices,
      peak.couplings,
      peak.confidence,
      peak.estimated
    ])
  ]);
}
