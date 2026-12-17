// An Interactive 3D transport that answers the app's requests with a native helper's committed
// golden output (scripts/fixtures/engine3d-conformance/<platform>/<transcript>.jsonl), for tests
// only. It never invents a frame: every line it answers with is a golden line, with only the atom
// ids rewritten from the golden's to the app's (matched by molfile index).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Engine3DCoordinate, Engine3DCreateSessionRequest, Engine3DRequest } from "@chemdraft/engine3d-api";
import type { Engine3dSessionHandle, Engine3dSidecarSessionOutput, Engine3dTransport } from "./engine3dSidecar";

const ConformanceDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "scripts", "fixtures", "engine3d-conformance");

type Coordinates = Readonly<Record<string, Engine3DCoordinate>>;

export interface Engine3dGoldenRequest {
  request: Engine3DRequest;
  /** The golden's stdout lines for this request: those whose requestId is `<id>` or `<id>.event`. */
  lines: string[];
}

export interface Engine3dGolden {
  platform: string;
  transcript: string;
  /** The golden's header line. */
  header: Record<string, unknown>;
  /** The input's requests in the order the helper received them, each with its golden lines. */
  requests: Engine3dGoldenRequest[];
}

export function engine3dGoldenPath(platform: string, transcript: string): string {
  return join(ConformanceDir, platform, `${transcript}.jsonl`);
}

export function engine3dGoldenInputPath(transcript: string): string {
  // The input is the transcript's name up to its first dot.
  return join(ConformanceDir, "inputs", `${transcript.split(".")[0]}.jsonl`);
}

/** Read a committed golden and the input it was recorded from. */
export function readEngine3dGolden(platform: string, transcript: string): Engine3dGolden {
  const path = engine3dGoldenPath(platform, transcript);
  if (!existsSync(path)) {
    throw new Error(`No golden for ${platform}/${transcript} at ${path}: record it with scripts/engine3d-conformance.mjs and commit it.`);
  }
  const text = readFileSync(path, "utf8");
  const newline = text.indexOf("\n");
  if (newline === -1) throw new Error(`${path} has no header line.`);
  const header = JSON.parse(text.slice(0, newline)) as Record<string, unknown>;
  const stdout = text.slice(newline + 1).split("\n").filter(line => line.length > 0);
  const inputs = readFileSync(engine3dGoldenInputPath(transcript), "utf8").split("\n").filter(line => line.length > 0);
  const requests = inputs.map(line => JSON.parse(line) as Engine3DRequest).map(request => ({
    request,
    lines: stdout.filter(line => {
      const id = (JSON.parse(line) as { requestId?: string }).requestId;
      return id === request.requestId || id === `${request.requestId}.event`;
    })
  }));
  return { platform, transcript, header, requests };
}

/** One app request beside the golden request that answered it. */
export interface Engine3dReplayExchange {
  type: Engine3DRequest["type"];
  /** The app's n-th request of this type, from 1 (the start's createSession included). */
  ordinal: number;
  app: Engine3dReplayRequestSummary;
  golden: Engine3dReplayRequestSummary & { requestId: string };
  /** The lines answered, atom ids mapped to the app's. */
  answered: string[];
}

export interface Engine3dReplayRequestSummary {
  /** The dragged atom's molfile index, for beginDrag, updateDrag and endDrag. */
  atom?: number;
  target?: Engine3DCoordinate;
  /** createSession's seed coordinates. */
  seed?: Coordinates;
}

/** A coordinate frame the replay answered with, keyed by the app's atom ids. */
export interface Engine3dReplayFrame {
  type: Engine3DRequest["type"];
  ordinal: number;
  goldenRequestId: string;
  eventType: string;
  reason?: string;
  coords3dByAtomId: Coordinates;
}

export interface Engine3dReplayTransport extends Engine3dTransport {
  readonly exchanges: readonly Engine3dReplayExchange[];
  /** Every coordinate frame answered, in order. */
  readonly frames: readonly Engine3dReplayFrame[];
  /** What it answered, one line per exchange. */
  readonly log: readonly string[];
  /** How many requests of this type it has answered. */
  answered(type: Engine3DRequest["type"]): number;
}

interface ReplayHandle extends Engine3dSessionHandle {
  replies?: number;
}

/** Number a reply on its handle, from 1 per session in arrival order. */
function nextSeq(handle: ReplayHandle): number {
  handle.replies = (handle.replies ?? 0) + 1;
  return handle.replies;
}

function draggedAtomId(request: Engine3DRequest): string | undefined {
  return request.type === "beginDrag" || request.type === "updateDrag" || request.type === "endDrag" ? request.atomId : undefined;
}

export function createEngine3dReplayTransport(golden: Engine3dGolden): Engine3dReplayTransport {
  const exchanges: Engine3dReplayExchange[] = [];
  const frames: Engine3dReplayFrame[] = [];
  const log: string[] = [];
  const counts = new Map<string, number>();
  let goldenIds: readonly string[] | undefined;
  let appIds: readonly string[] | undefined;
  let sessions = 0;

  const indexIn = (ids: readonly string[] | undefined, id: string | undefined) => id === undefined || !ids ? undefined : ids.indexOf(id);
  /** The app's id for a golden atom id, by molfile index; an id with no app atom at its index is refused. */
  const toApp = (goldenId: string, ids: { golden?: readonly string[]; app?: readonly string[] }) => {
    const index = indexIn(ids.golden, goldenId);
    const appId = index !== undefined && index >= 0 ? ids.app?.[index] : undefined;
    if (appId === undefined) {
      throw new Error(`Replay ${golden.transcript}: the golden's atom ${goldenId} has no app atom at its molfile index`);
    }
    return appId;
  };
  const summary = (request: Engine3DRequest, ids: readonly string[] | undefined): Engine3dReplayRequestSummary => ({
    ...(draggedAtomId(request) !== undefined ? { atom: indexIn(ids, draggedAtomId(request)) } : {}),
    ...(request.type === "updateDrag" ? { target: request.target } : {}),
    ...(request.type === "createSession" ? { seed: request.input.coords3dByAtomId } : {})
  });

  const answer = (handle: ReplayHandle, lines: string[]): Engine3dSidecarSessionOutput => {
    const reply = (stdoutLines: string[]): Engine3dSidecarSessionOutput =>
      ({ processSessionId: handle.processSessionId, stdoutLines, stderr: "", exited: false, seq: nextSeq(handle) });
    if (lines.length === 0) return reply([]);
    const request = JSON.parse(lines[0]) as Engine3DRequest;
    // Counted as answered only once the match and the atom mapping below have succeeded.
    const ordinal = (counts.get(request.type) ?? 0) + 1;
    // Golden requests the app never sends (commit, for one) are skipped by matching on type.
    const match = golden.requests.filter(entry => entry.request.type === request.type)[ordinal - 1];
    if (!match) throw new Error(`Replay ${golden.transcript} has no golden answer for ${request.type} #${ordinal}`);
    // A createSession sets the id mapping for its own answer and everything after it.
    const ids = request.type === "createSession" && match.request.type === "createSession"
      ? { app: request.input.atomIdByMolfileIndex, golden: (match.request as Engine3DCreateSessionRequest).input.atomIdByMolfileIndex }
      : { app: appIds, golden: goldenIds };
    if (!ids.app || !ids.golden) throw new Error(`Replay ${golden.transcript}: ${request.type} #${ordinal} came before any createSession`);
    if (ids.app.length !== ids.golden.length) {
      throw new Error(`Replay ${golden.transcript}: the app's createSession has ${ids.app.length} atoms, the golden's ${ids.golden.length}`);
    }
    const app = summary(request, ids.app);
    const answeredBy = summary(match.request, ids.golden);
    if (app.atom !== answeredBy.atom || app.atom === -1) {
      throw new Error(`Replay ${golden.transcript}: the app's ${request.type} #${ordinal} drags atom index ${app.atom}, ` +
        `the golden's ${match.request.requestId} drags ${answeredBy.atom}`);
    }
    const mapId = (goldenId: string) => toApp(goldenId, ids);
    const mapCoords = (coords: Coordinates) => Object.fromEntries(Object.entries(coords).map(([id, point]) => [mapId(id), point]));
    const answeredFrames: Engine3dReplayFrame[] = [];
    const answered = match.lines.map(line => {
      const message = JSON.parse(line) as Record<string, unknown> & {
        coords3dByAtomId?: Coordinates; selectedAtomIds?: string[]; result?: Record<string, unknown>;
      };
      if (message.coords3dByAtomId) message.coords3dByAtomId = mapCoords(message.coords3dByAtomId);
      if (Array.isArray(message.selectedAtomIds)) message.selectedAtomIds = message.selectedAtomIds.map(mapId);
      if (message.result && typeof message.result === "object") {
        const result = { ...message.result };
        if (result.coords3dByAtomId && typeof result.coords3dByAtomId === "object") {
          result.coords3dByAtomId = mapCoords(result.coords3dByAtomId as Coordinates);
        }
        if (Array.isArray(result.selectedAtomIds)) result.selectedAtomIds = (result.selectedAtomIds as string[]).map(mapId);
        if (typeof result.draggedAtomId === "string") result.draggedAtomId = mapId(result.draggedAtomId);
        message.result = result;
      }
      if (message.coords3dByAtomId && typeof message.eventType === "string") {
        answeredFrames.push({
          type: request.type, ordinal, goldenRequestId: match.request.requestId, eventType: message.eventType,
          reason: typeof message.reason === "string" ? message.reason : undefined, coords3dByAtomId: message.coords3dByAtomId
        });
      }
      return JSON.stringify(message);
    });
    counts.set(request.type, ordinal);
    appIds = ids.app;
    goldenIds = ids.golden;
    frames.push(...answeredFrames);
    exchanges.push({ type: request.type, ordinal, app, golden: { ...answeredBy, requestId: match.request.requestId }, answered });
    log.push(`${request.type} #${ordinal} (${request.requestId}) answered with ${match.request.requestId}: ${answered.length} lines`);
    return reply(answered);
  };

  return {
    exchanges,
    frames,
    log,
    answered(type) {
      return counts.get(type) ?? 0;
    },
    async start(lines) {
      sessions += 1;
      const handle: ReplayHandle = { processSessionId: `replay-${golden.platform}-${golden.transcript}-${sessions}`, replies: 0 };
      return { handle, output: answer(handle, lines) };
    },
    async send(handle, lines) {
      return answer(handle, lines);
    },
    async poll(handle) {
      return answer(handle, []);
    },
    async stop(handle) {
      log.push(`stop ${handle.processSessionId}`);
      return { processSessionId: handle.processSessionId, stdoutLines: [], stderr: "", exited: true, seq: nextSeq(handle) };
    },
    busy() {
      return false;
    }
  };
}
