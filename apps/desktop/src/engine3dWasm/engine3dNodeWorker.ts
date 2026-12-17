/**
 * Test support: in-process stand-ins for the module worker, so the host can drive the real module
 * in Node. Each runs `createEngine3dWorkerCore` with the adapter's Node loader and passes messages
 * both ways as a worker would: asynchronously (`queueMicrotask`) and as structured clones.
 */
import { createNodeAvogadro3dSession } from "@chemdraft/avogadro3d-adapter/node";
import type { Avogadro3dSwitches } from "@chemdraft/avogadro3d-adapter";
import {
  createEngine3dWorkerCore,
  type Engine3dWorkerRequest,
  type Engine3dWorkerResponse,
  type Engine3dWorkerSession
} from "./engine3dWorkerCore";

export interface Engine3dNodeWorkerFactoryOptions {
  /** The session loader; the adapter's Node loader unless a test passes its own. */
  createSession?: (env: Avogadro3dSwitches) => Promise<Engine3dWorkerSession>;
}

export function createEngine3dNodeWorkerFactory(
  { createSession = createNodeAvogadro3dSession }: Engine3dNodeWorkerFactoryOptions = {}
): () => Worker {
  return () => {
    const events = new EventTarget();
    let terminated = false;
    let session: Engine3dWorkerSession | undefined;
    const core = createEngine3dWorkerCore({
      async createSession(env) {
        const created = await createSession(env);
        if (terminated) {
          created.dispose();
          throw new Error("The worker was terminated.");
        }
        session = created;
        return created;
      },
      post(message: Engine3dWorkerResponse) {
        if (terminated) return;
        const data = structuredClone(message);
        queueMicrotask(() => {
          if (!terminated) events.dispatchEvent(new MessageEvent("message", { data }));
        });
      }
    });
    const worker = {
      postMessage(message: Engine3dWorkerRequest) {
        if (terminated) return;
        const data = structuredClone(message);
        queueMicrotask(() => {
          if (!terminated) core.receive(data);
        });
      },
      terminate() {
        if (terminated) return;
        terminated = true;
        const current = session;
        session = undefined;
        current?.dispose();
      },
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events)
    };
    return worker as unknown as Worker;
  };
}
