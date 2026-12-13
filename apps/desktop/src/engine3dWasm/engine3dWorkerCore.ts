/**
 * The Interactive 3D module worker's message handling, free of the worker global so tests can run
 * it in-process. One worker holds one session: the first `init` loads the module, and each `lines`
 * batch, in arrival order, gets exactly one answer numbered from 1.
 *
 * The bounds the shell puts on the native helper's output are enforced here, before an answer is
 * posted, so an oversized reply never crosses to the host: more than 5 lines from one request, a
 * line over 4,194,304 bytes, or one batch's reply over 640 lines or 64 MB ends the session with a
 * `fatal` answer instead. After a `fatal` the core ignores every message.
 */
import type { Avogadro3dSwitches } from "@chemdraft/avogadro3d-adapter";
import {
  ENGINE3D_MAX_DIAGNOSTIC_CHARS,
  ENGINE3D_MAX_LINES_PER_REQUEST,
  ENGINE3D_MAX_MESSAGE_BYTES,
  ENGINE3D_MAX_UNREAD_BYTES,
  ENGINE3D_MAX_UNREAD_LINES,
  engine3dUtf8ByteLength
} from "./engine3dProtocolLimits";

export type Engine3dWorkerRequest =
  | { kind: "init"; env: Avogadro3dSwitches }
  | { kind: "lines"; lines: string[] };

export type Engine3dWorkerResponse =
  | { kind: "output"; seq: number; lines: string[]; diagnostics: string }
  | { kind: "fatal"; seq: number; message: string };

/** The part of an Avogadro 3D session the worker uses. */
export interface Engine3dWorkerSession {
  handle(line: string): string[];
  takeDiagnostics(): string;
  dispose(): void;
}

export interface Engine3dWorkerCoreOptions {
  createSession(env: Avogadro3dSwitches): Promise<Engine3dWorkerSession>;
  post(message: Engine3dWorkerResponse): void;
}

export interface Engine3dWorkerCore {
  receive(message: Engine3dWorkerRequest): void;
}

export const ENGINE3D_TOO_MANY_REQUEST_LINES =
  `Interactive 3D engine stopped: one request produced more than ${ENGINE3D_MAX_LINES_PER_REQUEST} output lines.`;
export const ENGINE3D_OUTPUT_LINE_TOO_LONG =
  `Interactive 3D engine stopped: an output line exceeds ${ENGINE3D_MAX_MESSAGE_BYTES} bytes.`;
export const ENGINE3D_TOO_MANY_UNREAD_LINES =
  `Interactive 3D engine stopped: more than ${ENGINE3D_MAX_UNREAD_LINES} unread output lines.`;
export const ENGINE3D_TOO_MANY_UNREAD_BYTES = "Interactive 3D engine stopped: more than 64 MB of unread output.";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createEngine3dWorkerCore({ createSession, post }: Engine3dWorkerCoreOptions): Engine3dWorkerCore {
  let loading: Promise<Engine3dWorkerSession | undefined> | undefined;
  let session: Engine3dWorkerSession | undefined;
  // Batches run one at a time, in arrival order, each after the module has loaded.
  let queue: Promise<void> = Promise.resolve();
  let answered = 0;
  let stopped = false;

  const fail = (message: string) => {
    if (stopped) return;
    stopped = true;
    post({ kind: "fatal", seq: answered + 1, message });
    try {
      session?.dispose();
    } catch {
      // The session is being abandoned; a failing dispose changes nothing.
    }
    session = undefined;
  };

  const answer = (lines: string[]) => {
    if (stopped || !session) return;
    const output: string[] = [];
    let bytes = 0;
    for (const line of lines) {
      let produced: string[];
      try {
        produced = session.handle(line);
      } catch (error) {
        fail(`Interactive 3D engine crashed: ${errorText(error)}`);
        return;
      }
      if (produced.length > ENGINE3D_MAX_LINES_PER_REQUEST) {
        fail(ENGINE3D_TOO_MANY_REQUEST_LINES);
        return;
      }
      for (const producedLine of produced) {
        const lineBytes = engine3dUtf8ByteLength(producedLine);
        if (lineBytes > ENGINE3D_MAX_MESSAGE_BYTES) {
          fail(ENGINE3D_OUTPUT_LINE_TOO_LONG);
          return;
        }
        bytes += lineBytes;
        output.push(producedLine);
        if (output.length > ENGINE3D_MAX_UNREAD_LINES) {
          fail(ENGINE3D_TOO_MANY_UNREAD_LINES);
          return;
        }
        if (bytes > ENGINE3D_MAX_UNREAD_BYTES) {
          fail(ENGINE3D_TOO_MANY_UNREAD_BYTES);
          return;
        }
      }
    }
    let diagnostics: string;
    try {
      diagnostics = session.takeDiagnostics().slice(0, ENGINE3D_MAX_DIAGNOSTIC_CHARS);
    } catch (error) {
      fail(`Interactive 3D engine crashed: ${errorText(error)}`);
      return;
    }
    answered += 1;
    post({ kind: "output", seq: answered, lines: output, diagnostics });
  };

  const load = (env: Avogadro3dSwitches) => {
    loading = (async () => {
      try {
        const created = await createSession(env);
        if (stopped) {
          created.dispose();
          return undefined;
        }
        session = created;
        return session;
      } catch (error) {
        fail(`Interactive 3D engine failed to load: ${errorText(error)}`);
        return undefined;
      }
    })();
  };

  return {
    receive(message) {
      if (stopped || !message || typeof message !== "object") return;
      if (message.kind === "init") {
        if (!loading) load(message.env ?? {});
        return;
      }
      if (message.kind === "lines") {
        const lines = Array.isArray(message.lines) ? message.lines : [];
        queue = queue.then(async () => {
          if (!loading) {
            // The host always posts init first; a batch without one has no session to go to.
            fail("Interactive 3D engine failed to load: no init message came before the first batch.");
            return;
          }
          await loading;
          answer(lines);
        });
      }
    }
  };
}
