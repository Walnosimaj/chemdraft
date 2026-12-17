# @chemdraft/engine3d-api

Pure protocol types and guards for ChemDraft's interactive 3D engine sessions.

This package intentionally has no native dependencies. It defines the stable newline-delimited
JSON contract between ChemDraft and its 3D engine, plus fake-engine helpers used by tests.

The engine is the Avogadro 3D WebAssembly module (`packages/avogadro3d-adapter`), run in a worker of
its own for each Interactive 3D session. The app sends each request as one protocol line to the
worker, the module's session handles it, and every line it prints comes back as one reply. The
product contract is ChemDraft-rendered and engine-optimized:

- ChemDraft owns the visible 3D Workspace panel.
- ChemDraft renders the scene in a React-owned WebGL canvas from the engine's coordinates.
- The engine (the module's session in its worker) owns molecule state, atom-drag constraints, and
  force-field optimization.
- Dragging is expressed in world-space coordinates through `beginDrag`, `updateDrag`, and `endDrag`.
- Coordinate events are latest-frame-wins from the React side; the protocol does not stream rendered images.
- `showViewport` / `hideViewport` window semantics are not part of the product protocol.

The older PNG/offscreen-frame protocol was removed because it made the visible interaction depend
on image transport instead of a real editor viewport. A future engine swap should preserve the
same product semantics: ChemDraft owns the panel, the engine owns 3D mechanics.
