// A scripted Interactive 3D transport for tests (imported by tests only). It stands where the
// Tauri transport stands, below the session functions in engine3dSidecar.ts, so a test drives
// the same code a user's session runs without mocking `invoke` for the session commands.
import type { Engine3DRequest } from "@chemdraft/engine3d-api";
import type { Engine3dSessionHandle, Engine3dSidecarSessionOutput, Engine3dTransport } from "./engine3dSidecar";

export type Engine3dTestCallKind = "start" | "send" | "poll" | "stop";

export interface Engine3dTestTransportCall {
  kind: Engine3dTestCallKind;
  /** The session the call belongs to; a start's is the id its handle will carry. */
  processSessionId: string;
  /** The first request line, parsed; `undefined` for a poll or a stop. */
  request?: Engine3DRequest;
  lines: string[];
  /** A start's options, as the session functions passed them. */
  options?: { tabId?: string };
}

/**
 * What a handler answers: the reply's stdout lines, or the fields of the reply to set. A reply is
 * numbered in dispatch order on its handle, as the Tauri transport numbers it; a `seq` set here
 * replaces that number (to stand for a transport that delivers a stale reply).
 */
export type Engine3dTestReply = readonly string[] | Partial<Omit<Engine3dSidecarSessionOutput, "processSessionId">> | undefined;

/**
 * Answers one transport call. `request` is the call's first request line, parsed, or `undefined`
 * for a poll and for a stop (which carry no lines, as with the shell's commands).
 */
export type Engine3dTestHandler = (
  request: Engine3DRequest | undefined,
  call: Engine3dTestTransportCall
) => Engine3dTestReply | Promise<Engine3dTestReply>;

export interface Engine3dTestTransportOptions {
  /** Hold every start unanswered until the test calls `releaseStart()`. */
  holdStart?: boolean;
  /** Override `busy`; the default is never busy, as the Tauri transport is. */
  busy?: (handle: Engine3dSessionHandle) => boolean;
  /** The process session id of the n-th start (from 1); the default is `process-<n>`. */
  processSessionId?: (startNumber: number) => string;
}

export interface Engine3dTestTransport extends Engine3dTransport {
  /** Every call in the order the session functions made it. */
  readonly calls: readonly Engine3dTestTransportCall[];
  /** Every request line sent (starts and sends), parsed, in order. */
  requests(): Engine3DRequest[];
  /** One session's starts, sends and stops (polls left out): `start`, `send <type>`, `stop`. */
  sessionLog(processSessionId: string): string[];
  /** The process session ids in the order they started. */
  sessionIds(): string[];
  /** How many starts the test is holding unanswered. */
  heldStarts(): number;
  /** How many calls have been made whose replies are not out yet (held starts included). */
  pendingCalls(): number;
  /** Let the oldest held start answer; resolves once its reply is out. */
  releaseStart(): Promise<void>;
  /** Hold (or stop holding) the starts that come after this call. */
  setHoldStart(hold: boolean): void;
}

interface TestHandle extends Engine3dSessionHandle {
  replies: number;
}

function parseRequest(lines: readonly string[]): Engine3DRequest | undefined {
  const line = lines[0];
  return line ? JSON.parse(line) as Engine3DRequest : undefined;
}

export function createEngine3dTestTransport(
  handler: Engine3dTestHandler,
  options: Engine3dTestTransportOptions = {}
): Engine3dTestTransport {
  const calls: Engine3dTestTransportCall[] = [];
  const held: { release: () => void; answered: Promise<void> }[] = [];
  let hold = options.holdStart === true;
  let starts = 0;
  let pending = 0;

  const answer = async (handle: TestHandle, call: Engine3dTestTransportCall): Promise<Engine3dSidecarSessionOutput> => {
    // Numbered as it is dispatched, so a reply that comes back late is stale.
    handle.replies += 1;
    const seq = handle.replies;
    pending += 1;
    try {
      const reply = await handler(call.request, call);
      const fields = Array.isArray(reply) ? { stdoutLines: [...reply] } : (reply ?? {}) as Partial<Engine3dSidecarSessionOutput>;
      return {
        stderr: "",
        exited: false,
        seq,
        ...fields,
        stdoutLines: [...(fields.stdoutLines ?? [])],
        processSessionId: handle.processSessionId
      };
    } finally {
      pending -= 1;
    }
  };
  const ownHandle = (handle: Engine3dSessionHandle): TestHandle => {
    const own = handle as Partial<TestHandle> & Engine3dSessionHandle;
    if (typeof own.replies !== "number") (own as TestHandle).replies = 0;
    return own as TestHandle;
  };
  const record = (kind: Engine3dTestCallKind, handle: Engine3dSessionHandle, lines: string[]) => {
    const call: Engine3dTestTransportCall = { kind, processSessionId: handle.processSessionId, request: parseRequest(lines), lines: [...lines] };
    calls.push(call);
    return call;
  };

  return {
    calls,
    async start(lines, startOptions) {
      starts += 1;
      const handle: TestHandle = { processSessionId: options.processSessionId?.(starts) ?? `process-${starts}`, replies: 0 };
      const call = record("start", handle, lines);
      call.options = { ...startOptions };
      if (hold) {
        let release!: () => void;
        let answered!: () => void;
        const released = new Promise<void>(resolve => { release = resolve; });
        held.push({ release, answered: new Promise<void>(resolve => { answered = resolve; }) });
        pending += 1;
        try {
          await released;
        } finally {
          pending -= 1;
        }
        try {
          return { handle, output: await answer(handle, call) };
        } finally {
          queueMicrotask(answered);
        }
      }
      return { handle, output: await answer(handle, call) };
    },
    async send(handle, lines) {
      return answer(ownHandle(handle), record("send", handle, lines));
    },
    async poll(handle) {
      return answer(ownHandle(handle), record("poll", handle, []));
    },
    async stop(handle) {
      return answer(ownHandle(handle), record("stop", handle, []));
    },
    busy(handle) {
      return options.busy?.(handle) ?? false;
    },
    requests() {
      return calls.flatMap(call => call.request ? [call.request] : []);
    },
    sessionLog(processSessionId) {
      return calls.filter(call => call.processSessionId === processSessionId && call.kind !== "poll")
        .map(call => call.kind === "send" ? `send ${call.request?.type ?? "nothing"}` : call.kind);
    },
    sessionIds() {
      return calls.filter(call => call.kind === "start").map(call => call.processSessionId);
    },
    heldStarts() {
      return held.length;
    },
    pendingCalls() {
      return pending;
    },
    async releaseStart() {
      const next = held.shift();
      if (!next) throw new Error("No start is being held");
      next.release();
      await next.answered;
    },
    setHoldStart(value) {
      hold = value;
    }
  };
}
