import { Icon } from "../icons";
import { DOCUMENT_ZOOM_PRESETS, documentZoomCommandId } from "../documentZoom";
import { useToolbarWidgetState } from "./toolbarWidgets";
import { usePaletteButtonInvoke } from "./toolbarCells";
import { PaletteControlTooltip } from "./toolbarTooltip";

// The three parts show ChemDraft's own tooltip, as the tools beside them do. A native `title` would
// show the web view's built-in tooltip in the system style instead. The menu sits in a span because
// a <select> cannot hold the tooltip's span.
export function DocumentZoomControls() {
  const { currentZoom: zoom, onInvoke } = useToolbarWidgetState();
  const percent = zoom ? zoom.scale * 100 : undefined;
  const preset = DOCUMENT_ZOOM_PRESETS.find(value => percent !== undefined && Math.abs(value - percent) < 0.000001);
  const outDisabled = !zoom || zoom.scale <= zoom.minZoom;
  const inDisabled = !zoom || zoom.scale >= zoom.maxZoom;
  const zoomOut = usePaletteButtonInvoke("view.zoomOut", onInvoke, outDisabled);
  const zoomIn = usePaletteButtonInvoke("view.zoomIn", onInvoke, inDisabled);
  return <div className="document-zoom-controls" role="group" aria-label="Document zoom" data-palette-control="true">
    <PaletteControlTooltip tooltip="Zoom Out">
      <button type="button" className="icon-button" aria-label="Zoom Out"
        disabled={outDisabled} {...zoomOut}>
        <Icon name="zoomOut" />
      </button>
    </PaletteControlTooltip>
    <PaletteControlTooltip tooltip="Document zoom percentage">
      <span className="document-zoom-percent">
        <select className="toolbar-select" aria-label="Document zoom percentage" disabled={!zoom}
          value={preset === undefined ? "current" : String(preset)}
          onChange={event => {
            const value = DOCUMENT_ZOOM_PRESETS.find(percent => String(percent) === event.target.value);
            if (value !== undefined) onInvoke(documentZoomCommandId(value));
          }}>
          {preset === undefined ? <option value="current" disabled>{percent === undefined ? "—" : `${Number(percent.toFixed(1))}%`}</option> : null}
          {DOCUMENT_ZOOM_PRESETS.map(value => <option key={value} value={value}>{value}%</option>)}
        </select>
      </span>
    </PaletteControlTooltip>
    <PaletteControlTooltip tooltip="Zoom In">
      <button type="button" className="icon-button" aria-label="Zoom In"
        disabled={inDisabled} {...zoomIn}>
        <Icon name="zoomIn" />
      </button>
    </PaletteControlTooltip>
  </div>;
}
