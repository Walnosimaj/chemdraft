/**
 * Interactive 3D on the WebAssembly module: an `Engine3dTransport` that runs each session in a
 * worker of its own (`engine3dWorker.ts`), in place of the shell's native helper.
 *
 * It keeps the Tauri transport's contract: `start` and `send` resolve when their own answer is in
 * or after 250 ms, whichever is first, with every reply queued so far (oldest first), and `poll`
 * returns the queue at once. On top of that it does what the shell did for the helper: it bounds
 * what may wait unread, stops a session that does not answer within the deadline, and logs each
 * line as a summary without payloads.
 *
 * One batch is in the worker at a time; the rest wait here, in order. Because the engine relaxes a
 * little on every drag update, a skipped frame can change the settled shape: a held updateDrag
 * batch is replaced by a newer one only while a reply has been outstanding for over 250 ms, and
 * each replacement is counted and logged.
 *
 * Every session's state lives on its handle, which the caller keeps in its own state. Nothing here
 * holds a session, worker or queue at module level.
 */
import type {
  Engine3dSessionHandle,
  Engine3dSidecarSessionOutput,
  Engine3dTransport
} from "../engine3dSidecar";
import {
  ENGINE3D_MAX_BATCH_LINES,
  ENGINE3D_MAX_DIAGNOSTIC_CHARS,
  ENGINE3D_MAX_UNREAD_BYTES,
  ENGINE3D_MAX_UNREAD_LINES,
  engine3dLogField,
  engine3dLogText,
  engine3dProtocolLineSummary,
  engine3dUtf8ByteLength,
  normalizeEngine3dProtocolLines
} from "./engine3dProtocolLimits";
import {
  ENGINE3D_TOO_MANY_UNREAD_BYTES,
  ENGINE3D_TOO_MANY_UNREAD_LINES,
  type Engine3dWorkerRequest,
  type Engine3dWorkerResponse
} from "./engine3dWorkerCore";

/** How long `start` and `send` wait for their own answer, and how long a reply may take before a held updateDrag may be replaced. */
export const ENGINE3D_MODULE_REPLY_WAIT_MS = 250;
/** How long a session may go without answering its oldest batch. */
export const ENGINE3D_MODULE_DEFAULT_DEADLINE_MS = 12_000;

export const ENGINE3D_TOO_MANY_HELD_LINES =
  `Interactive 3D engine stopped: more than ${ENGINE3D_MAX_BATCH_LINES} protocol messages waiting to be sent.`;

export function createEngine3dModuleWorker(): Worker {
  return new Worker(new URL("./engine3dWorker.ts", import.meta.url), { type: "module" });
}

export interface Engine3dModuleTransportOptions {
  /** Creates one session's worker; `createEngine3dModuleWorker` unless a test passes its own. */
  workerFactory?: () => Worker;
  /** One diagnostic line (A-08b passes `logEngine3dDiagnostic`). */
  log?: (line: string) => void;
  deadlineMs?: number;
}

/** A send (or the start) waiting for the answer to its batch. */
interface Ticket {
  readonly id: number;
}

interface Batch {
  lines: string[];
  /** When the host took the batch: the deadline runs from the oldest batch still unanswered. */
  acceptedAt: number;
  /** The calls this batch answers; a replaced batch hands its calls to the one replacing it. */
  tickets: Ticket[];
  allUpdateDrag: boolean;
  seq?: number;
  postedAt?: number;
}

interface Waiter {
  ticket?: Ticket;
  resolve(output: Engine3dSidecarSessionOutput): void;
  timer: ReturnType<typeof setTimeout>;
}

interface ModuleSession {
  readonly id: string;
  readonly worker: Worker;
  readonly write?: (text: string) => void;
  /** Replies not yet handed to a caller, in `seq` order. */
  replies: { seq: number; lines: string[] }[];
  unreadLines: number;
  unreadBytes: number;
  stderr: string;
  inFlight?: Batch;
  held: Batch[];
  heldLines: number;
  posted: number;
  replacements: number;
  waiters: Set<Waiter>;
  deadlineTimer?: ReturnType<typeof setTimeout>;
  ended?: { reason: string; timedOut: boolean };
}

const sessionKey = Symbol("engine3dModuleSession");

type ModuleSessionHandle = Engine3dSessionHandle & { readonly [sessionKey]?: ModuleSession };

function sessionOf(handle: Engine3dSessionHandle): ModuleSession | undefined {
  return (handle as ModuleSessionHandle)[sessionKey];
}

function isUpdateDragLine(line: string): boolean {
  try {
    const message: unknown = JSON.parse(line);
    return typeof message === "object" && message !== null && (message as { type?: unknown }).type === "updateDrag";
  } catch {
    return false;
  }
}

function refusal(error: unknown): string {
  // Tauri rejects a command with its error text as a plain string; so does this transport.
  return error instanceof Error ? error.message : String(error);
}

function appendText(existing: string, text: string): string {
  if (!text) return existing;
  if (!existing || existing.endsWith("\n")) return existing + text;
  return `${existing}\n${text}`;
}

export function createEngine3dModuleTransport({
  workerFactory = createEngine3dModuleWorker,
  log,
  deadlineMs = ENGINE3D_MODULE_DEFAULT_DEADLINE_MS
}: Engine3dModuleTransportOptions = {}): Engine3dTransport {
  let sessionCount = 0;
  let ticketCount = 0;
  const deadlineText = `Interactive 3D engine stopped: no answer within ${deadlineMs / 1000} seconds.`;
  const now = () => Date.now();

  const drain = (session: ModuleSession): Engine3dSidecarSessionOutput => {
    const stdoutLines: string[] = [];
    let seq: number | undefined;
    for (const reply of session.replies) {
      stdoutLines.push(...reply.lines);
      seq = reply.seq;
    }
    const stderr = session.stderr;
    session.replies = [];
    session.unreadLines = 0;
    session.unreadBytes = 0;
    session.stderr = "";
    return {
      processSessionId: session.id,
      stdoutLines,
      stderr,
      exited: session.ended !== undefined,
      ...(seq === undefined ? {} : { seq }),
      ...(session.ended?.timedOut ? { timedOut: true } : {})
    };
  };

  const settle = (session: ModuleSession, waiter: Waiter) => {
    if (!session.waiters.delete(waiter)) return;
    clearTimeout(waiter.timer);
    waiter.resolve(drain(session));
  };

  const wait = (session: ModuleSession, ticket?: Ticket): Promise<Engine3dSidecarSessionOutput> => {
    if (session.ended) return Promise.resolve(drain(session));
    return new Promise(resolve => {
      const waiter: Waiter = {
        ticket,
        resolve,
        timer: setTimeout(() => settle(session, waiter), ENGINE3D_MODULE_REPLY_WAIT_MS)
      };
      session.waiters.add(waiter);
    });
  };

  const end = (session: ModuleSession, reason: string, { timedOut = false, quiet = false } = {}) => {
    if (session.ended) return;
    session.ended = { reason, timedOut };
    clearTimeout(session.deadlineTimer);
    session.deadlineTimer = undefined;
    session.inFlight = undefined;
    session.held = [];
    session.heldLines = 0;
    try {
      session.worker.terminate();
    } catch {
      // Already gone.
    }
    session.write?.(`exited: ${reason}`);
    if (!quiet) session.stderr = appendText(session.stderr, `${reason}\n`);
    for (const waiter of [...session.waiters]) settle(session, waiter);
  };

  const armDeadline = (session: ModuleSession) => {
    clearTimeout(session.deadlineTimer);
    session.deadlineTimer = undefined;
    const oldest = session.inFlight ?? session.held[0];
    if (!oldest || session.ended) return;
    session.deadlineTimer = setTimeout(
      () => end(session, deadlineText, { timedOut: true }),
      Math.max(0, oldest.acceptedAt + deadlineMs - now())
    );
  };

  const post = (session: ModuleSession, batch: Batch) => {
    session.posted += 1;
    batch.seq = session.posted;
    batch.postedAt = now();
    session.inFlight = batch;
    if (session.write) {
      for (const line of batch.lines) session.write(`-> ${engine3dProtocolLineSummary(line)}`);
    }
    const message: Engine3dWorkerRequest = { kind: "lines", lines: batch.lines };
    try {
      session.worker.postMessage(message);
    } catch (error) {
      end(session, `Interactive 3D engine stopped: ${refusal(error)}`);
    }
  };

  const receive = (session: ModuleSession, data: Engine3dWorkerResponse | undefined) => {
    if (session.ended) return;
    if (data?.kind === "fatal") {
      end(session, String(data.message));
      return;
    }
    const batch = session.inFlight;
    if (data?.kind !== "output" || !batch || data.seq !== batch.seq) {
      end(session, "Interactive 3D engine stopped: an answer arrived that matches no request.");
      return;
    }
    const lines = Array.isArray(data.lines) ? data.lines.map(String) : [];
    const diagnostics = typeof data.diagnostics === "string" ? data.diagnostics.slice(0, ENGINE3D_MAX_DIAGNOSTIC_CHARS) : "";
    session.write?.(`reply ${batch.seq} after ${now() - (batch.postedAt ?? now())} ms`);
    if (session.unreadLines + lines.length > ENGINE3D_MAX_UNREAD_LINES) {
      end(session, ENGINE3D_TOO_MANY_UNREAD_LINES);
      return;
    }
    let bytes = 0;
    for (const line of lines) bytes += engine3dUtf8ByteLength(line);
    if (session.unreadBytes + bytes > ENGINE3D_MAX_UNREAD_BYTES) {
      end(session, ENGINE3D_TOO_MANY_UNREAD_BYTES);
      return;
    }
    if (session.write) {
      for (const line of lines) session.write(`<- ${engine3dProtocolLineSummary(line)}`);
      for (const line of diagnostics.split(/\r?\n/)) {
        if (line) session.write(`stderr: ${engine3dLogText(line)}`);
      }
    }
    session.replies.push({ seq: batch.seq, lines });
    session.unreadLines += lines.length;
    session.unreadBytes += bytes;
    session.stderr = appendText(session.stderr, diagnostics);
    session.inFlight = undefined;
    const next = session.held.shift();
    if (next) {
      session.heldLines -= next.lines.length;
      post(session, next);
    }
    armDeadline(session);
    for (const waiter of [...session.waiters]) {
      if (waiter.ticket && batch.tickets.includes(waiter.ticket)) settle(session, waiter);
    }
  };

  const accept = (session: ModuleSession, lines: string[]): Ticket => {
    const ticket: Ticket = { id: ++ticketCount };
    const batch: Batch = { lines, acceptedAt: now(), tickets: [ticket], allUpdateDrag: false };
    const inFlight = session.inFlight;
    if (!inFlight) {
      post(session, batch);
      armDeadline(session);
      return ticket;
    }
    batch.allUpdateDrag = lines.every(isUpdateDragLine);
    const last = session.held.at(-1);
    const waited = now() - (inFlight.postedAt ?? now());
    if (batch.allUpdateDrag && last?.allUpdateDrag && waited > ENGINE3D_MODULE_REPLY_WAIT_MS) {
      // The newest target wins; the replaced batch's calls are answered with this one.
      session.held[session.held.length - 1] = {
        ...batch,
        acceptedAt: last.acceptedAt,
        tickets: [...last.tickets, ticket]
      };
      session.heldLines += lines.length - last.lines.length;
      session.replacements += 1;
      session.write?.(`replaced held updateDrag (${session.replacements} this session)`);
    } else {
      session.held.push(batch);
      session.heldLines += lines.length;
    }
    if (session.heldLines > ENGINE3D_MAX_BATCH_LINES) end(session, ENGINE3D_TOO_MANY_HELD_LINES);
    return ticket;
  };

  const unknownSession = (handle: Engine3dSessionHandle): Engine3dSidecarSessionOutput => ({
    processSessionId: handle.processSessionId,
    stdoutLines: [],
    stderr: "",
    exited: true
  });

  return {
    async start(lines, options) {
      let checked: string[];
      try {
        checked = normalizeEngine3dProtocolLines(lines, true);
      } catch (error) {
        throw refusal(error);
      }
      sessionCount += 1;
      const id = `engine3d-module-${sessionCount}`;
      const tabId = options?.tabId;
      const prefix = tabId === undefined ? id : `${id} (tab ${engine3dLogField(tabId)})`;
      let worker: Worker;
      try {
        worker = workerFactory();
      } catch (error) {
        throw refusal(error);
      }
      const createdAt = now();
      const session: ModuleSession = {
        id,
        worker,
        ...(log ? { write: (text: string) => log(`${prefix} ${text}`) } : {}),
        replies: [],
        unreadLines: 0,
        unreadBytes: 0,
        stderr: "",
        held: [],
        heldLines: 0,
        posted: 0,
        replacements: 0,
        waiters: new Set()
      };
      const handle: ModuleSessionHandle = { processSessionId: id };
      Object.defineProperty(handle, sessionKey, { value: session, enumerable: false });

      worker.addEventListener("message", (event: MessageEvent<Engine3dWorkerResponse>) => receive(session, event.data));
      worker.addEventListener("error", (event: Event) => {
        const message = (event as ErrorEvent).message;
        end(session, `Interactive 3D engine crashed: ${message || "the worker failed."}`);
      });
      worker.addEventListener("messageerror", () => {
        end(session, "Interactive 3D engine stopped: an answer could not be read.");
      });
      session.write?.("started module worker");

      // No switches until A-09 passes them.
      const init: Engine3dWorkerRequest = { kind: "init", env: {} };
      try {
        worker.postMessage(init);
      } catch (error) {
        end(session, `Interactive 3D engine stopped: ${refusal(error)}`);
      }
      const ticket: Ticket = { id: ++ticketCount };
      if (!session.ended) {
        // The start's batch is accepted at the worker's creation: the deadline covers the load.
        post(session, { lines: checked, acceptedAt: createdAt, tickets: [ticket], allUpdateDrag: false });
        armDeadline(session);
      }
      const output = await wait(session, ticket);
      return { handle, output };
    },

    async send(handle, lines) {
      let checked: string[];
      try {
        checked = normalizeEngine3dProtocolLines(lines, false);
      } catch (error) {
        throw refusal(error);
      }
      const session = sessionOf(handle);
      if (!session) return unknownSession(handle);
      if (session.ended) return drain(session);
      const ticket = accept(session, checked);
      return wait(session, ticket);
    },

    async poll(handle) {
      const session = sessionOf(handle);
      return session ? drain(session) : unknownSession(handle);
    },

    async stop(handle) {
      const session = sessionOf(handle);
      if (!session) return unknownSession(handle);
      if (!session.ended) {
        session.write?.("stopping");
        end(session, "stopped", { quiet: true });
      }
      return drain(session);
    },

    busy(handle) {
      const session = sessionOf(handle);
      return !!session && !session.ended && (session.inFlight !== undefined || session.held.length > 0);
    }
  };
}
