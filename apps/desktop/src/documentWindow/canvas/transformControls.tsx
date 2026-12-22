import { isEditableTarget } from "../../editableTarget";
import {
  type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent,
  useLayoutEffect, useRef
} from "react";
import type {
  ObjectResizeCorner, ObjectResizeInputState, ObjectResizeReadoutState, ObjectRotateReadoutState, ProjectedPlaneTiltReadoutState,
  RotationInputState
} from "../types/gestureStateTypes";

export function ArtObjectTransformFrame({
  frameStyle,
  compactResizeHandles = false,
  targetLabel,
  canProjectedPlaneTilt,
  rotationHandlesVisible,
  rotateReadout,
  projectedPlaneTiltReadout,
  rotationInput,
  resizeReadout,
  resizeInput,
  onRotatePointerDown,
  onRotateDoubleClick,
  onProjectedPlaneTiltPointerDown,
  onProjectedPlaneTiltDoubleClick,
  onRotationInputChange,
  onRotationInputKeep,
  onRotationInputHome,
  onRotationInputCancel,
  onResizePointerDown,
  onResizeDoubleClick,
  onResizeInputChange,
  onResizeInputKeep,
  onResizeInputHome,
  onResizeInputCancel
}: {
  frameStyle?: CSSProperties;
  compactResizeHandles?: boolean;
  targetLabel: string;
  canProjectedPlaneTilt: boolean;
  rotationHandlesVisible: boolean;
  rotateReadout?: ObjectRotateReadoutState;
  projectedPlaneTiltReadout?: ProjectedPlaneTiltReadoutState;
  rotationInput?: RotationInputState;
  resizeReadout?: ObjectResizeReadoutState;
  resizeInput?: ObjectResizeInputState;
  onRotatePointerDown(event: PointerEvent<HTMLButtonElement>): void;
  onRotateDoubleClick(event: ReactMouseEvent<HTMLButtonElement>): void;
  onProjectedPlaneTiltPointerDown(event: PointerEvent<HTMLButtonElement>): void;
  onProjectedPlaneTiltDoubleClick(event: ReactMouseEvent<HTMLButtonElement>): void;
  onRotationInputChange(nextInput: RotationInputState): void;
  onRotationInputKeep(input: RotationInputState): void;
  onRotationInputHome(input: RotationInputState): void;
  onRotationInputCancel(input: RotationInputState): void;
  onResizePointerDown(corner: ObjectResizeCorner): (event: PointerEvent<HTMLButtonElement>) => void;
  onResizeDoubleClick(corner: ObjectResizeCorner): (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onResizeInputChange(nextInput: ObjectResizeInputState): void;
  onResizeInputKeep(input: ObjectResizeInputState): void;
  onResizeInputHome(input: ObjectResizeInputState): void;
  onResizeInputCancel(input: ObjectResizeInputState): void;
}) {
  const zRotationHandleVisible = rotationHandlesVisible || rotateReadout !== undefined;
  const projectedPlaneTiltHandleVisible = rotationHandlesVisible || projectedPlaneTiltReadout !== undefined;
  return (
    <div
      className={`object-transform-frame${compactResizeHandles ? " object-resize-compact" : ""}`}
      data-art-transform-frame="true"
      data-has-tilt3d={canProjectedPlaneTilt ? "true" : undefined}
      style={frameStyle ?? { inset: 0 }}
    >
      <ObjectResizeHandles
        targetLabel={targetLabel}
        onResizeDoubleClick={onResizeDoubleClick}
        onResizeStart={onResizePointerDown}
      />
      {resizeReadout && !resizeInput ? (
        <ObjectResizeReadout
          scaleXPercent={resizeReadout.scaleXPercent}
          scaleYPercent={resizeReadout.scaleYPercent}
        />
      ) : null}
      {zRotationHandleVisible ? (
        <button
          type="button"
          className="object-rotate-handle"
          aria-label={`Rotate ${targetLabel}`}
          data-selection-rotate-handle="true"
          title={`Rotate ${targetLabel}`}
          onPointerDown={onRotatePointerDown}
          onDoubleClick={onRotateDoubleClick}
        >
          <RotateSelectionIcon />
          {rotateReadout ? (
            <RotateSelectionReadout degrees={rotateReadout.degrees} />
          ) : null}
        </button>
      ) : null}
      {canProjectedPlaneTilt && projectedPlaneTiltHandleVisible ? (
        <button
          type="button"
          className="object-tilt3d-handle"
          aria-label={`X/Y rotate ${targetLabel}`}
          data-selection-tilt3d-handle="true"
          title={`X/Y rotate ${targetLabel}`}
          onPointerDown={onProjectedPlaneTiltPointerDown}
          onDoubleClick={onProjectedPlaneTiltDoubleClick}
        >
          <ProjectedPlaneTiltIcon />
          {projectedPlaneTiltReadout ? (
            <ProjectedPlaneTiltReadout
              label={projectedPlaneTiltReadout.label}
              limited={projectedPlaneTiltReadout.limited}
            />
          ) : null}
        </button>
      ) : null}
      {rotationInput ? (
        <RotationInputPopover
          input={rotationInput}
          onKeep={onRotationInputKeep}
          onHome={onRotationInputHome}
          onCancel={onRotationInputCancel}
          onChange={onRotationInputChange}
        />
      ) : null}
      {resizeInput ? (
        <ObjectResizeInputPopover
          input={resizeInput}
          onKeep={onResizeInputKeep}
          onHome={onResizeInputHome}
          onCancel={onResizeInputCancel}
          onChange={onResizeInputChange}
        />
      ) : null}
    </div>
  );
}

export function ObjectResizeHandles({
  targetLabel,
  onResizeDoubleClick,
  onResizeStart
}: {
  targetLabel: string;
  onResizeDoubleClick(corner: ObjectResizeCorner): (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onResizeStart(corner: ObjectResizeCorner): (event: PointerEvent<HTMLButtonElement>) => void;
}) {
  const corners: ObjectResizeCorner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

  return (
    <>
      {corners.map((corner) => (
        <button
          aria-label={`Resize ${targetLabel} ${corner.replace("-", " ")}`}
          className={`object-resize-handle object-resize-${corner}`}
          data-object-resize-corner={corner}
          key={corner}
          title={`Resize ${targetLabel}`}
          type="button"
          onPointerDown={onResizeStart(corner)}
          onDoubleClick={onResizeDoubleClick(corner)}
        />
      ))}
    </>
  );
}

export function RotationInputPopover({
  input,
  onKeep,
  onHome,
  onCancel,
  onChange
}: {
  input: RotationInputState;
  onKeep(input: RotationInputState): void;
  onHome(input: RotationInputState): void;
  onCancel(input: RotationInputState): void;
  onChange(input: RotationInputState): void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  // Each opening (a new start document) takes focus into its first field with the angle selected,
  // so typing replaces it. A native context menu closing, or the rotate handle's own press, can
  // move focus back to the canvas or the handle just after the entry mounts; reclaim it then, but
  // never from another text field the user moved to.
  useLayoutEffect(() => {
    const claim = (opening: boolean) => {
      const form = formRef.current;
      const field = form?.querySelector<HTMLInputElement>("input");
      if (!form || !field) return;
      const active = form.ownerDocument.activeElement;
      if (active && form.contains(active)) {
        if (opening && active === field) field.select();
        return;
      }
      if (active && active !== form.ownerDocument.body && isEditableTarget(active)) return;
      field.focus({ preventScroll: true });
      field.select();
    };
    claim(true);
    const timers = [0, 16, 80, 250].map(delay => window.setTimeout(() => claim(false), delay));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [input.startDocument]);
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onKeep(input);
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Tab" && event.ctrlKey) return;
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel(input);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement) {
      // Explicit: a form with two fields and no submit button (X/Y) has no implicit submission.
      event.preventDefault();
      onKeep(input);
    }
  };
  const stopPointerPropagation = (event: PointerEvent<HTMLFormElement>) => {
    event.stopPropagation();
  };

  return (
    <form
      ref={formRef}
      aria-label={`${input.targetLabel} rotation entry`}
      className="object-rotation-input-popover"
      data-rotation-input-popover="true"
      data-rotation-input-kind={input.kind}
      onSubmit={handleSubmit}
      onPointerDown={stopPointerPropagation}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={handleKeyDown}
    >
      {input.kind === "z" ? (
        <label className="object-rotation-input-field">
          <span>Z</span>
          <input
            aria-label="Z rotation degrees"
            autoFocus
            inputMode="decimal"
            type="text"
            value={input.draftZDegrees}
            onChange={(event) => onChange({ ...input, draftZDegrees: event.currentTarget.value })}
          />
        </label>
      ) : (
        <>
          <label className="object-rotation-input-field">
            <span>X</span>
            <input
              aria-label="X rotation degrees"
              autoFocus
              inputMode="decimal"
              type="text"
              value={input.draftXDegrees}
              onChange={(event) => onChange({ ...input, draftXDegrees: event.currentTarget.value })}
            />
          </label>
          <label className="object-rotation-input-field">
            <span>Y</span>
            <input
              aria-label="Y rotation degrees"
              inputMode="decimal"
              type="text"
              value={input.draftYDegrees}
              onChange={(event) => onChange({ ...input, draftYDegrees: event.currentTarget.value })}
            />
          </label>
        </>
      )}
      <span aria-hidden="true" className="object-rotation-input-unit">°</span>
      <button
        aria-label={input.kind === "z" ? "Set Z rotation to 0 degrees" : "Set X/Y rotation to 0 degrees"}
        className="object-rotation-input-action"
        title={input.kind === "z" ? "Set Z rotation to 0 degrees" : "Set X/Y rotation to 0 degrees"}
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onHome(input);
        }}
      >
        <HomeInputIcon />
      </button>
      <button
        aria-label="Cancel rotation entry"
        className="object-rotation-input-action"
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onCancel(input);
        }}
      >
        <CancelRotationInputIcon />
      </button>
    </form>
  );
}

/** One typed stretch value; for a picture (`linkedAxes`) it sets both axes. */
function linkedObjectResizeDraft(input: ObjectResizeInputState, axis: "x" | "y", value: string): ObjectResizeInputState {
  if (input.linkedAxes) return { ...input, draftXPercent: value, draftYPercent: value };
  return axis === "x" ? { ...input, draftXPercent: value } : { ...input, draftYPercent: value };
}

export function ObjectResizeInputPopover({
  input,
  onKeep,
  onHome,
  onCancel,
  onChange
}: {
  input: ObjectResizeInputState;
  onKeep(input: ObjectResizeInputState): void;
  onHome(input: ObjectResizeInputState): void;
  onCancel(input: ObjectResizeInputState): void;
  onChange(input: ObjectResizeInputState): void;
}) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onKeep(input);
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Tab" && event.ctrlKey) return;
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel(input);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement) {
      // Explicit: a form with two fields and no submit button has no implicit submission.
      event.preventDefault();
      onKeep(input);
    }
  };
  const stopPointerPropagation = (event: PointerEvent<HTMLFormElement>) => {
    event.stopPropagation();
  };

  return (
    <form
      aria-label={`${input.targetLabel} stretch entry`}
      className="object-scale-input-popover"
      data-scale-input-popover="true"
      data-scale-input-corner={input.corner}
      onSubmit={handleSubmit}
      onPointerDown={stopPointerPropagation}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={handleKeyDown}
    >
      <label className="object-scale-input-field">
        <span>X</span>
        <input
          aria-label="X stretch percent"
          autoFocus
          inputMode="decimal"
          type="text"
          value={input.draftXPercent}
          onChange={(event) => onChange(linkedObjectResizeDraft(input, "x", event.currentTarget.value))}
        />
      </label>
      <label className="object-scale-input-field">
        <span>Y</span>
        <input
          aria-label="Y stretch percent"
          inputMode="decimal"
          type="text"
          value={input.draftYPercent}
          onChange={(event) => onChange(linkedObjectResizeDraft(input, "y", event.currentTarget.value))}
        />
      </label>
      <span aria-hidden="true" className="object-scale-input-unit">%</span>
      <button
        aria-label="Restore stretch home"
        className="object-scale-input-action"
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onHome(input);
        }}
      >
        <HomeInputIcon />
      </button>
      <button
        aria-label="Cancel stretch entry"
        className="object-scale-input-action"
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onCancel(input);
        }}
      >
        <CancelRotationInputIcon />
      </button>
    </form>
  );
}

function HomeInputIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M2.5 7.3L8 2.9l5.5 4.4" />
      <path d="M4.2 7.1v6h3V9.7h1.6v3.4h3v-6" />
    </svg>
  );
}

function CancelRotationInputIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
    </svg>
  );
}

export function ObjectResizeReadout({
  scaleXPercent,
  scaleYPercent
}: {
  scaleXPercent: number;
  scaleYPercent: number;
}) {
  return (
    <span
      className="object-resize-readout"
      data-object-resize-readout="true"
      aria-label={`Object scale X ${scaleXPercent} percent Y ${scaleYPercent} percent`}
    >
      X {scaleXPercent}% Y {scaleYPercent}%
    </span>
  );
}

export function RotateSelectionIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-rotate-icon="double-headed">
      <path
        className="object-rotate-arc"
        d="M7 8.9a6.9 6.9 0 0 1 10.2-1.3"
      />
      <path
        className="object-rotate-arrow"
        d="M17.4 4.6l0.4 4.1-4.1-0.3"
      />
      <path
        className="object-rotate-arc"
        d="M17 15.1a6.9 6.9 0 0 1-10.2 1.3"
      />
      <path
        className="object-rotate-arrow"
        d="M6.6 19.4l-0.4-4.1 4.1 0.3"
      />
    </svg>
  );
}

export function RotateSelectionReadout({ degrees }: { degrees: number }) {
  return (
    <span
      className="object-rotate-readout"
      data-rotate-readout="true"
      aria-label={`Rotation ${degrees} degrees`}
    >
      {degrees}
      <span aria-hidden="true">°</span>
    </span>
  );
}

export function ProjectedPlaneTiltIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-tilt3d-icon="circular-arrow">
      <path
        className="object-tilt3d-loop"
        d="M4.2 12.4c0-4.1 4-7.2 9-7.2 4.7 0 8.4 2.8 8.6 6.7"
      />
      <path
        className="object-tilt3d-return"
        d="M4.7 14.1c1.4 2.9 4.7 4.7 8.7 4.7"
      />
      <path
        className="object-tilt3d-arrowhead"
        d="M11.2 10.6l7.2 5.5-7.2 5.5v-3.7H7.9v-3.6h3.3z"
      />
    </svg>
  );
}

export function ProjectedPlaneTiltReadout({ label, limited }: { label: string; limited: boolean }) {
  return (
    <span
      className="object-tilt3d-readout"
      data-tilt3d-readout="true"
      data-tilt3d-limited={limited ? "true" : undefined}
      aria-label={limited ? `3D rotate limited ${label}` : `3D rotate ${label}`}
    >
      {label}
    </span>
  );
}
