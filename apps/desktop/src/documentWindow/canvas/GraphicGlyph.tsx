import { bracketLabelPlan } from "@chemdraft/layout-engine";
import { type createElement, memo } from "react";
import type { BracketObject, GraphicObject } from "@chemdraft/chem-core";
import { type NativeArtPaintPlan, type NativeArtVisualPlan, bracketGlyphPathD, planNativeArtVisual } from "@chemdraft/layout-engine";
import { markFrame } from "../canvasPrimitives";
import { graphicObjectIsFreehandPath } from "../documentLookup";
import { type DocumentObjectProjection, artProjectionSvgTransform } from "./objectProjection";
import { svgEffectFilterRegionForPlan } from "./svgEffectRegion";

export function BracketGlyph({ object, projection }: { object: BracketObject; projection?: DocumentObjectProjection }) {
  const width = Math.max(object.width, 1);
  const height = Math.max(object.height, 1);
  // Shared generator with SVG export (layout-engine) so canvas and export cannot drift.
  const pathD = bracketGlyphPathD(object.bracketKind, width, height, undefined, object.side);
  const label = bracketLabelPlan(object);
  return (
    <svg
      className="bracket-glyph"
      style={{ overflow: "visible" }}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        className="bracket-glyph-path"
        d={pathD}
        transform={projection?.matrix ? artProjectionSvgTransform(width, height, projection.matrix) : undefined}
      />
      {label ? <text className="bracket-repeat-label" x={label.x} y={label.y} fontSize={label.fontSize}
        fontFamily={label.fontFamily} fill="#172026" stroke="none"
        transform={projection?.matrix ? artProjectionSvgTransform(width, height, projection.matrix) : undefined}>{label.text}</text> : null}
    </svg>
  );
}

function reactSvgPaintAttrs(
  attribute: "fill" | "stroke",
  paint: NativeArtPaintPlan,
  id: string
): Record<string, string | number | undefined> {
  const value = reactSvgPaintValue(paint, id);
  if (paint.kind === "solid") {
    return {
      [attribute]: value,
      [`${attribute}Opacity`]: paint.opacity === 1 ? undefined : paint.opacity
    };
  }
  return { [attribute]: value };
}

function reactSvgPaintValue(paint: NativeArtPaintPlan, id: string): string {
  if (paint.kind === "none") {
    return "none";
  }
  if (paint.kind === "solid") {
    return paint.color;
  }
  return `url(#${id})`;
}

function reactSvgPaintDefinitions(paint: NativeArtPaintPlan, id: string) {
  if (paint.kind === "linear-gradient") {
    return (
      <defs key={`${id}-defs`}>
        <linearGradient
          id={id}
          x1={paint.x1}
          y1={paint.y1}
          x2={paint.x2}
          y2={paint.y2}
          gradientTransform={paint.gradientTransform}
          gradientUnits="userSpaceOnUse"
        >
          {paint.stops.map((stop, index) => (
            <stop
              key={`${id}-stop-${index}`}
              offset={`${Number((stop.offset * 100).toFixed(4))}%`}
              stopColor={stop.color}
              stopOpacity={stop.opacity === 1 ? undefined : stop.opacity}
            />
          ))}
        </linearGradient>
      </defs>
    );
  }

  if (paint.kind === "radial-gradient") {
    return (
      <defs key={`${id}-defs`}>
        <radialGradient
          id={id}
          cx={paint.cx}
          cy={paint.cy}
          r={paint.r}
          fx={paint.fx}
          fy={paint.fy}
          gradientTransform={paint.gradientTransform}
          gradientUnits="userSpaceOnUse"
        >
          {paint.stops.map((stop, index) => (
            <stop
              key={`${id}-stop-${index}`}
              offset={`${Number((stop.offset * 100).toFixed(4))}%`}
              stopColor={stop.color}
              stopOpacity={stop.opacity === 1 ? undefined : stop.opacity}
            />
          ))}
        </radialGradient>
      </defs>
    );
  }

  return null;
}

function reactSvgFlattenedMarker(
  marker: NonNullable<NativeArtVisualPlan["markerEnd"]>,
  terminal: NonNullable<NativeArtVisualPlan["markerEndTerminal"]>,
  id: string,
  placement: "start" | "end",
  color: string,
  opacity: number
) {
  const size = Math.max(2, marker.sizePx);
  const half = size / 2;
  const direction = marker.angleDegrees === 0
    ? markerTerminalDirection(terminal)
    : { x: Math.cos(marker.angleDegrees * Math.PI / 180), y: Math.sin(marker.angleDegrees * Math.PI / 180) };
  const normal = { x: -direction.y, y: direction.x };
  const tip = terminal.point;
  const markerPoint = (back: number, offset: number) => ({
    x: tip.x - direction.x * back + normal.x * offset,
    y: tip.y - direction.y * back + normal.y * offset
  });
  const markerPath = (points: ReadonlyArray<{ x: number; y: number }>, closed = true) => [
    `M ${points[0]?.x ?? tip.x} ${points[0]?.y ?? tip.y}`,
    ...points.slice(1).map((point) => `L ${point.x} ${point.y}`),
    closed ? "Z" : ""
  ].filter(Boolean).join(" ");
  const sharedStroke = {
    stroke: color,
    strokeOpacity: opacity === 1 ? undefined : opacity,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const
  };
  const sharedProps = {
    id,
    "data-graphic-marker": placement
  };

  if (marker.kind === "filled-arrow") {
    return <path key={id} {...sharedProps} d={markerPath([tip, markerPoint(size, -half), markerPoint(size, half)])} fill={color} fillOpacity={opacity === 1 ? undefined : opacity} stroke="none" />;
  }
  if (marker.kind === "half-arrow") {
    // Fishhook: a single-sided barb (radical / single-electron pushing). One triangle on one side of
    // the shaft; the inner point sits slightly back along the shaft so the hook reads as a curl.
    return <path key={id} {...sharedProps} d={markerPath([tip, markerPoint(size, -half), markerPoint(size * 0.4, 0)])} fill={color} fillOpacity={opacity === 1 ? undefined : opacity} stroke="none" />;
  }
  if (marker.kind === "open-arrow") {
    return <path key={id} {...sharedProps} d={[
      `M ${tip.x} ${tip.y}`,
      `L ${markerPoint(size, -half).x} ${markerPoint(size, -half).y}`,
      `M ${tip.x} ${tip.y}`,
      `L ${markerPoint(size, half).x} ${markerPoint(size, half).y}`
    ].join(" ")} fill="none" strokeWidth={Math.max(1.4, size * 0.16)} {...sharedStroke} />;
  }
  if (marker.kind === "chevron") {
    return <path key={id} {...sharedProps} d={markerPath([
      tip,
      markerPoint(size * 0.82, -half),
      markerPoint(size * 0.52, 0),
      markerPoint(size * 0.82, half)
    ])} fill={color} fillOpacity={opacity === 1 ? undefined : opacity} stroke="none" />;
  }
  if (marker.kind === "diamond") {
    return <path key={id} {...sharedProps} d={markerPath([
      tip,
      markerPoint(size * 0.5, -half),
      markerPoint(size, 0),
      markerPoint(size * 0.5, half)
    ])} fill={color} fillOpacity={opacity === 1 ? undefined : opacity} stroke="none" />;
  }
  if (marker.kind === "dot") {
    const center = markerPoint(half, 0);
    return <circle key={id} {...sharedProps} cx={center.x} cy={center.y} r={Math.max(1, size * 0.38)} fill={color} fillOpacity={opacity === 1 ? undefined : opacity} />;
  }

  const barStart = markerPoint(0, -half);
  const barEnd = markerPoint(0, half);
  return <path key={id} {...sharedProps} d={`M ${barStart.x} ${barStart.y} L ${barEnd.x} ${barEnd.y}`} fill="none" strokeWidth={Math.max(1.4, size * 0.16)} {...sharedStroke} />;
}

/** The no-reaction X: two short segments crossing the shaft at its midpoint, rotated ±45° to the
 *  local tangent so the mark tracks the arrow's angle (and the curve, for arcs). */
function reactSvgShaftMark(
  mark: NonNullable<NativeArtVisualPlan["shaftMark"]>,
  id: string,
  color: string,
  strokeWidth: number,
  opacity: number
) {
  const direction = mark.direction;
  const normal = { x: -direction.y, y: direction.x };
  const arm = mark.sizePx / 2;
  const invSqrt2 = Math.SQRT1_2;
  // Unit vectors at ±45° to the tangent.
  const armA = { x: (direction.x + normal.x) * invSqrt2, y: (direction.y + normal.y) * invSqrt2 };
  const armB = { x: (direction.x - normal.x) * invSqrt2, y: (direction.y - normal.y) * invSqrt2 };
  const d = [
    `M ${mark.point.x - armA.x * arm} ${mark.point.y - armA.y * arm}`,
    `L ${mark.point.x + armA.x * arm} ${mark.point.y + armA.y * arm}`,
    `M ${mark.point.x - armB.x * arm} ${mark.point.y - armB.y * arm}`,
    `L ${mark.point.x + armB.x * arm} ${mark.point.y + armB.y * arm}`
  ].join(" ");
  return (
    <path
      key={id}
      id={id}
      data-graphic-shaft-mark={mark.kind}
      d={d}
      fill="none"
      stroke={color}
      strokeOpacity={opacity === 1 ? undefined : opacity}
      strokeWidth={Math.max(1.6, strokeWidth)}
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
    />
  );
}

function markerTerminalDirection(terminal: NonNullable<NativeArtVisualPlan["markerEndTerminal"]>) {
  const length = Math.hypot(terminal.direction.x, terminal.direction.y);
  return Number.isFinite(length) && length > 0.001
    ? { x: terminal.direction.x / length, y: terminal.direction.y / length }
    : { x: 1, y: 0 };
}

function reactSvgEffectDefinitions(plan: NativeArtVisualPlan, id: string) {
  const effects = plan.effects.filter((effect): effect is Extract<NativeArtVisualPlan["effects"][number], { kind: "shadow" | "glow" }> =>
    effect.kind === "shadow" || effect.kind === "glow"
  );
  if (effects.length === 0) {
    return null;
  }

  const filterChildren: ReturnType<typeof createElement>[] = [];
  const mergeInputs: string[] = [];
  effects.forEach((effect) => {
    if (effect.kind === "shadow") {
      const blurResult = `${id}-shadow-blur`;
      const offsetResult = `${id}-shadow-offset`;
      const floodResult = `${id}-shadow-color`;
      const result = `${id}-shadow`;
      filterChildren.push(
        <feGaussianBlur key={blurResult} in="SourceAlpha" stdDeviation={effect.blurPx} result={blurResult} />,
        <feOffset
          key={offsetResult}
          in={blurResult}
          dx={effect.offsetX}
          dy={effect.offsetY}
          result={offsetResult}
        />,
        <feFlood key={floodResult} floodColor={effect.color} floodOpacity={effect.opacity} result={floodResult} />,
        <feComposite key={result} in={floodResult} in2={offsetResult} operator="in" result={result} />
      );
      mergeInputs.push(result);
      return;
    }

    const spreadResult = `${id}-glow-spread`;
    const blurInput = effect.spreadPx > 0 ? spreadResult : "SourceAlpha";
    const blurResult = `${id}-glow-blur`;
    const floodResult = `${id}-glow-color`;
    const compositeResult = `${id}-glow`;
    if (effect.spreadPx > 0) {
      filterChildren.push(
        <feMorphology
          key={spreadResult}
          in="SourceAlpha"
          operator="dilate"
          radius={effect.spreadPx}
          result={spreadResult}
        />
      );
    }
    filterChildren.push(
      <feGaussianBlur key={blurResult} in={blurInput} stdDeviation={effect.blurPx} result={blurResult} />,
      <feFlood key={floodResult} floodColor={effect.color} floodOpacity={effect.opacity} result={floodResult} />,
      <feComposite key={compositeResult} in={floodResult} in2={blurResult} operator="in" result={compositeResult} />
    );
    mergeInputs.push(compositeResult);
  });
  const region = svgEffectFilterRegionForPlan(plan);

  return (
    <defs>
      <filter
        id={id}
        filterUnits="userSpaceOnUse"
        x={region.x}
        y={region.y}
        width={region.width}
        height={region.height}
        colorInterpolationFilters="sRGB"
      >
        {filterChildren}
        <feMerge>
          {mergeInputs.map((input, index) => <feMergeNode key={`${id}-merge-${index}`} in={input} />)}
        </feMerge>
      </filter>
    </defs>
  );
}

function reactSvgEffectSourceProps(plan: NativeArtVisualPlan, effectFilterId: string, includeFill: boolean) {
  const hasFilter = plan.effects.some((candidate) => candidate.kind === "shadow" || candidate.kind === "glow");
  if (!hasFilter) {
    return undefined;
  }

  const sourceFill = includeFill && plan.fill.paint.kind !== "none" ? "#000000" : "none";
  const sourceStroke = plan.capabilities.supportsStroke && plan.stroke.paint.kind !== "none" ? "#000000" : "none";
  return {
    className: "graphic-glyph-effect-source",
    "data-graphic-effect-source": "true",
    fill: sourceFill,
    stroke: sourceStroke,
    strokeWidth: plan.stroke.width,
    strokeDasharray: plan.stroke.dasharray,
    strokeLinecap: plan.stroke.lineCap,
    strokeLinejoin: plan.stroke.lineJoin,
    strokeMiterlimit: plan.stroke.miterLimit,
    vectorEffect: "non-scaling-stroke" as const,
    pointerEvents: "none" as const,
    filter: `url(#${effectFilterId})`
  };
}

function reactSvgSketchEffectPaths(plan: NativeArtVisualPlan, objectId: string) {
  const sketch = plan.effects.find((effect) => effect.kind === "sketch");
  if (!sketch) {
    return null;
  }

  return sketch.paths.map((path, index) => (
    <path
      key={`graphic-sketch-${objectId}-${index}`}
      className="graphic-glyph-sketch"
      d={path.d}
      fill={path.fill ?? "none"}
      stroke={path.stroke}
      strokeWidth={path.strokeWidth}
      strokeOpacity={sketch.opacity === 1 ? undefined : sketch.opacity}
      strokeLinecap="round"
      strokeLinejoin="round"
      pointerEvents="none"
    />
  ));
}

function reactSvgSketchEffectSourcePaths(plan: NativeArtVisualPlan, objectId: string, effectFilterId: string) {
  const hasFilter = plan.effects.some((effect) => effect.kind === "shadow" || effect.kind === "glow");
  const sketch = plan.effects.find((effect) => effect.kind === "sketch");
  if (!hasFilter || !sketch) {
    return null;
  }

  return sketch.paths.map((path, index) => (
    <path
      key={`graphic-sketch-effect-source-${objectId}-${index}`}
      className="graphic-glyph-effect-source"
      data-graphic-effect-source="true"
      d={path.d}
      fill={path.fill && path.fill !== "none" ? "#000000" : "none"}
      stroke="#000000"
      strokeWidth={path.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      filter={`url(#${effectFilterId})`}
      pointerEvents="none"
    />
  ));
}

/**
 * How a picture object is drawn on the canvas (`PageSvgSurface` decides, with chem-core's `planDocumentPictureDisplay`):
 * - `shown`: its pixels;
 * - `memory-limit`: a placeholder box at its frame, because the document's pictures together pass
 *   the display memory limit (`PICTURE_DISPLAY_MEMORY_LIMIT_BYTES`);
 * - `none`: nothing at all, for the invisible edit-chrome copy (`DocumentObjectView`), which is never
 *   seen or hit and so never needs the picture's pixels.
 * Display only: the object and its data are untouched, and saving and exports draw every picture.
 */
export type PictureDisplayMode = "shown" | "memory-limit" | "none";

export const GraphicGlyph = memo(function GraphicGlyph({ object, definitionPrefix = "", pictureDisplay = "shown" }: {
  object: GraphicObject; definitionPrefix?: string; pictureDisplay?: PictureDisplayMode;
}) {
  const plan = markFrame("render art object", () => planNativeArtVisual(object, { coordinateSpace: "local" }));
  if (object.graphicKind === "image" && object.data.image) {
    const image = object.data.image;
    return (
      <svg className="graphic-glyph" viewBox={`0 0 ${object.width} ${object.height}`} preserveAspectRatio="none"
        opacity={plan.opacity === 1 ? undefined : plan.opacity} aria-hidden="true"
        data-picture-display={pictureDisplay === "shown" ? undefined : pictureDisplay}>
        {pictureDisplay === "shown" ? (
          <image
            className="graphic-glyph-image"
            href={`data:${image.mimeType};base64,${image.dataBase64}`}
            x={0} y={0} width={object.width} height={object.height}
            preserveAspectRatio="none" pointerEvents="all"
          />
        ) : pictureDisplay === "memory-limit" ? <PicturePlaceholderBox width={object.width} height={object.height} /> : null}
      </svg>
    );
  }
  const freehandPath = graphicObjectIsFreehandPath(object);
  const width = plan.width;
  const height = plan.height;
  const line = plan.line;
  const visibleLine = plan.visibleLine ?? plan.line;
  const strokeColor = plan.stroke.color;
  const strokeWidth = plan.stroke.width;
  const strokeDasharray = plan.stroke.dasharray;
  const cornerRadius = plan.cornerRadius;
  const fillMode = plan.fill.mode;
  const gradientId = `${definitionPrefix}graphic-gloss-${object.id}`;
  const effectFilterId = `${definitionPrefix}graphic-effects-${object.id}`;
  const fillPaintId = `${definitionPrefix}graphic-fill-${object.id}`;
  const strokePaintId = `${definitionPrefix}graphic-stroke-${object.id}`;
  const markerStartId = `${definitionPrefix}graphic-marker-start-${object.id}`;
  const markerEndId = `${definitionPrefix}graphic-marker-end-${object.id}`;
  const pathD = plan.pathD;
  const visiblePathD = plan.visiblePathD ?? pathD;
  const projectionTransform = plan.projectionTransform;
  const glossGradient = plan.glossGradient;
  const hitStrokeWidth = Math.max(strokeWidth + 10, 14);
  const closedFillHitTarget = plan.capabilities.supportsFill && !plan.capabilities.isOpenStroke;
  const pathFillHitTarget = freehandPath || closedFillHitTarget || !plan.capabilities.supportsStroke;
  const hasSketchEffect = plan.effects.some((effect) => effect.kind === "sketch");
  const sketchPaths = reactSvgSketchEffectPaths(plan, object.id);
  const sketchEffectSourcePaths = reactSvgSketchEffectSourcePaths(plan, object.id, effectFilterId);
  const shapeEffectSourceProps = hasSketchEffect ? undefined : reactSvgEffectSourceProps(plan, effectFilterId, closedFillHitTarget);
  const strokeEffectSourceProps = hasSketchEffect ? undefined : reactSvgEffectSourceProps(plan, effectFilterId, false);
  const pathEffectSourceProps = hasSketchEffect ? undefined : reactSvgEffectSourceProps(plan, effectFilterId, pathFillHitTarget);
  const fillPaintProps = fillMode === "gloss"
    ? { fill: `url(#${gradientId})`, fillOpacity: plan.fill.opacity === 1 ? undefined : plan.fill.opacity }
    : reactSvgPaintAttrs("fill", plan.fill.paint, fillPaintId);
  const sharedStrokeProps = {
    ...reactSvgPaintAttrs("stroke", plan.stroke.paint, strokePaintId),
    strokeWidth,
    strokeDasharray,
    strokeLinecap: plan.stroke.lineCap,
    strokeLinejoin: plan.stroke.lineJoin,
    strokeMiterlimit: plan.stroke.miterLimit,
    vectorEffect: "non-scaling-stroke" as const
  };
  const cleanStrokeProps = hasSketchEffect
    ? { ...sharedStrokeProps, stroke: "none" }
    : sharedStrokeProps;
  const markerStart = plan.markerStart && plan.markerStartTerminal
    ? reactSvgFlattenedMarker(plan.markerStart, plan.markerStartTerminal, markerStartId, "start", strokeColor, plan.stroke.opacity)
    : null;
  const markerEnd = plan.markerEnd && plan.markerEndTerminal
    ? reactSvgFlattenedMarker(plan.markerEnd, plan.markerEndTerminal, markerEndId, "end", strokeColor, plan.stroke.opacity)
    : null;
  const shaftMark = plan.shaftMark
    ? reactSvgShaftMark(plan.shaftMark, `graphic-shaft-mark-${object.id}`, strokeColor, strokeWidth, plan.stroke.opacity)
    : null;
  return (
    <svg
      className="graphic-glyph"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      opacity={plan.opacity === 1 ? undefined : plan.opacity}
      aria-hidden="true"
    >
      {reactSvgPaintDefinitions(plan.fill.paint, fillPaintId)}
      {reactSvgPaintDefinitions(plan.stroke.paint, strokePaintId)}
      {reactSvgEffectDefinitions(plan, effectFilterId)}
      {fillMode === "gloss" ? (
        <defs>
          <radialGradient
            id={gradientId}
            cx={glossGradient?.cx}
            cy={glossGradient?.cy}
            r={glossGradient?.r}
            gradientTransform={glossGradient?.gradientTransform}
            gradientUnits="userSpaceOnUse"
          >
            {glossGradient?.stops.map((stop, index) => (
              <stop
                key={`gloss-stop-${index}`}
                offset={`${Number((stop.offset * 100).toFixed(4))}%`}
                stopColor={stop.color}
                stopOpacity={stop.opacity === 1 ? undefined : stop.opacity}
              />
            ))}
          </radialGradient>
        </defs>
      ) : null}
      {plan.projectedShapePathD ? (
        <>
          {closedFillHitTarget ? (
            <path
              className="graphic-glyph-hit-target"
              data-graphic-hit-fill="true"
              d={plan.projectedShapePathD}
              fill="transparent"
              stroke="transparent"
              strokeWidth={hitStrokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              pointerEvents="all"
            />
          ) : null}
          {shapeEffectSourceProps ? (
            <path
              d={plan.projectedShapePathD}
              {...shapeEffectSourceProps}
            />
          ) : null}
          {sketchEffectSourcePaths}
          <path
            className="graphic-glyph-stroke graphic-glyph-projected-shape"
            d={plan.projectedShapePathD}
            {...fillPaintProps}
            {...cleanStrokeProps}
          />
          {sketchPaths}
        </>
      ) : (
        <g className={projectionTransform ? "graphic-glyph-transform" : undefined} transform={projectionTransform}>
          {object.graphicKind === "ellipse" ? (
            <>
              <ellipse
                className="graphic-glyph-hit-target"
                data-graphic-hit-fill="true"
                cx={width / 2}
                cy={height / 2}
                rx={Math.max(width / 2 - strokeWidth / 2, 0.5)}
                ry={Math.max(height / 2 - strokeWidth / 2, 0.5)}
                fill="transparent"
                stroke="transparent"
                strokeWidth={hitStrokeWidth}
                vectorEffect="non-scaling-stroke"
                pointerEvents="all"
              />
              {shapeEffectSourceProps ? (
                <ellipse
                  cx={width / 2}
                  cy={height / 2}
                  rx={Math.max(width / 2 - strokeWidth / 2, 0.5)}
                  ry={Math.max(height / 2 - strokeWidth / 2, 0.5)}
                  {...shapeEffectSourceProps}
                />
              ) : null}
              {sketchEffectSourcePaths}
              <ellipse
                className="graphic-glyph-stroke graphic-glyph-shape"
                cx={width / 2}
                cy={height / 2}
                rx={Math.max(width / 2 - strokeWidth / 2, 0.5)}
                ry={Math.max(height / 2 - strokeWidth / 2, 0.5)}
                {...fillPaintProps}
                {...cleanStrokeProps}
              />
              {sketchPaths}
            </>
          ) : object.graphicKind === "rect" ? (
            <>
              <rect
                className="graphic-glyph-hit-target"
                data-graphic-hit-fill="true"
                x={strokeWidth / 2}
                y={strokeWidth / 2}
                width={Math.max(width - strokeWidth, 0.5)}
                height={Math.max(height - strokeWidth, 0.5)}
                rx={cornerRadius}
                ry={cornerRadius}
                fill="transparent"
                stroke="transparent"
                strokeWidth={hitStrokeWidth}
                vectorEffect="non-scaling-stroke"
                pointerEvents="all"
              />
              {shapeEffectSourceProps ? (
                <rect
                  x={strokeWidth / 2}
                  y={strokeWidth / 2}
                  width={Math.max(width - strokeWidth, 0.5)}
                  height={Math.max(height - strokeWidth, 0.5)}
                  rx={cornerRadius}
                  ry={cornerRadius}
                  {...shapeEffectSourceProps}
                />
              ) : null}
              {sketchEffectSourcePaths}
              <rect
                className="graphic-glyph-stroke graphic-glyph-shape"
                x={strokeWidth / 2}
                y={strokeWidth / 2}
                width={Math.max(width - strokeWidth, 0.5)}
                height={Math.max(height - strokeWidth, 0.5)}
                rx={cornerRadius}
                ry={cornerRadius}
                {...fillPaintProps}
                {...cleanStrokeProps}
              />
              {sketchPaths}
            </>
          ) : pathD ? (
          <>
            <path
              className="graphic-glyph-hit-target"
              data-graphic-hit-fill={pathFillHitTarget ? "true" : undefined}
              d={pathD}
              fill={pathFillHitTarget ? "transparent" : "none"}
              stroke="transparent"
              strokeWidth={hitStrokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              pointerEvents={pathFillHitTarget ? "all" : "stroke"}
            />
            {pathEffectSourceProps ? (
              <path
                d={visiblePathD}
                {...pathEffectSourceProps}
              />
            ) : null}
            {sketchEffectSourcePaths}
            <path
              className="graphic-glyph-stroke graphic-glyph-path"
              d={visiblePathD}
              {...(freehandPath || plan.capabilities.supportsFill ? fillPaintProps : { fill: "none" })}
              {...cleanStrokeProps}
            />
            {sketchPaths}
            {markerStart}
            {markerEnd}
            {shaftMark}
          </>
        ) : line && visibleLine ? (
          <>
            <line
              className="graphic-glyph-hit-target"
              x1={line.x1}
              y1={line.y1}
              x2={line.x2}
              y2={line.y2}
              stroke="transparent"
              strokeWidth={hitStrokeWidth}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              pointerEvents="stroke"
            />
            {strokeEffectSourceProps ? (
              <line
                x1={visibleLine.x1}
                y1={visibleLine.y1}
                x2={visibleLine.x2}
                y2={visibleLine.y2}
                {...strokeEffectSourceProps}
              />
            ) : null}
            {sketchEffectSourcePaths}
            <line
              className="graphic-glyph-stroke"
              x1={visibleLine.x1}
              y1={visibleLine.y1}
              x2={visibleLine.x2}
              y2={visibleLine.y2}
              {...cleanStrokeProps}
            />
            {sketchPaths}
            {markerStart}
            {markerEnd}
            {shaftMark}
          </>
        ) : (
          <line className="graphic-glyph-stroke" x1="0" y1="0" x2={width} y2={height} {...sharedStrokeProps} />
        )}
        </g>
      )}
    </svg>
  );
});

/**
 * A picture over the display memory limit: the placeholder box drawn for objects that cannot be shown
 * (layout-engine's `fallbackObjectFragment`: white, 4 px corners, a grey 1 px edge and an 11 px grey
 * label), at the picture's own frame. The box and its label are only drawn: they take no pointer
 * events, so its rounded corners and its edge (half a pixel outside the frame) change nothing. The
 * picture's hits go to a transparent, unstroked rectangle exactly at the frame, which is where the
 * picture itself would take them.
 */
function PicturePlaceholderBox({ width, height }: { width: number; height: number }) {
  return (
    <>
      <rect className="graphic-glyph-picture-placeholder" x={0} y={0} width={width} height={height} rx={4}
        fill="#ffffff" stroke="#69757d" strokeWidth={1} pointerEvents="none" />
      {/* A nested SVG clips the label to the frame, so a small picture's label never spills out. */}
      <svg x={0} y={0} width={width} height={height} overflow="hidden" pointerEvents="none">
        <text x={8} y={20} fontFamily="Arial, sans-serif" fontSize={11} fill="#52616b">Picture not shown (memory limit)</text>
      </svg>
      <rect className="graphic-glyph-picture-placeholder-hit" x={0} y={0} width={width} height={height}
        fill="transparent" stroke="none" strokeWidth={0} pointerEvents="fill" />
    </>
  );
}
