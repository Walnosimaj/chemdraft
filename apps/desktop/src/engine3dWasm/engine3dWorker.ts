/**
 * The Interactive 3D module worker: one per session (`engine3dModuleHost.ts`). Everything it needs
 * is imported statically and its listener is installed while the entry evaluates, so no message
 * is lost and the build's worker checks (no top-level await or dynamic import) hold. The module
 * itself loads on the host's `init`, never at startup.
 */
import { recordWorkerEntryEvaluation } from "../workers/entryEvaluation";
import { createEngine3dWorkerCore, type Engine3dWorkerRequest, type Engine3dWorkerResponse } from "./engine3dWorkerCore";
import { createAvogadro3dWasmSession } from "./avogadro3dWasmLoader";

recordWorkerEntryEvaluation("engine3d", import.meta.url);

const core = createEngine3dWorkerCore({
  createSession: createAvogadro3dWasmSession,
  post: message => (globalThis as unknown as { postMessage(message: Engine3dWorkerResponse): void }).postMessage(message)
});

globalThis.addEventListener("message", ((event: MessageEvent<Engine3dWorkerRequest>) => core.receive(event.data)) as EventListener);
