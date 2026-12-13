import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PINNED_AVOGADROLIBS_COMMIT } from "../packages/avogadro3d-adapter/src/pins";
import {
  checkEngine3dModule,
  MODULE_HANDSHAKE_SESSION,
  moduleHandshakeProblem,
  moduleHandshakeRequests
} from "./check-engine3d-module.mjs";

const commit = PINNED_AVOGADROLIBS_COMMIT;
const coordinates = { a1: { x: 0, y: 0, z: 0 }, a2: { x: 1.5, y: 0, z: 0 }, a3: { x: 2, y: 1.3, z: 0.1 } };
const engine = { name: "avogadro3d-wasm", version: "engine3d-module-1", sourceCommit: commit };

type Message = Record<string, unknown>;

function transcript({ engineValues = engine, ready = true } = {}): string {
  const envelope = { protocolVersion: 2, sessionId: MODULE_HANDSHAKE_SESSION };
  const response = (requestId: string, result?: Message): Message =>
    ({ ...envelope, requestId, type: "response", ok: true, ...(result ? { result } : {}) });
  const messages: Message[] = [
    response("check-create", { sessionId: MODULE_HANDSHAKE_SESSION }),
    ...(ready ? [{
      ...envelope, requestId: "check-create.event", type: "event", eventType: "ready",
      capabilities: { headlessPhysics: true, forceField: "UFF" }, coords3dByAtomId: coordinates
    }] : []),
    response("check-ping"),
    response("check-commit", {
      sessionId: MODULE_HANDSHAKE_SESSION, graphSignature: "check", bondSignature: "check", engine: engineValues,
      forceField: { name: "UFF", avogadroBacked: true }, coords3dByAtomId: coordinates
    }),
    response("check-dispose")
  ];
  return messages.map((message) => `${JSON.stringify(message)}\n`).join("");
}

describe("moduleHandshakeProblem", () => {
  it("accepts a correct transcript", () => {
    expect(moduleHandshakeProblem(transcript(), commit)).toBeUndefined();
  });

  it("names a wrong engine name, version or commit exactly", () => {
    const problem = (values: Partial<typeof engine>) =>
      moduleHandshakeProblem(transcript({ engineValues: { ...engine, ...values } }), commit);
    expect(problem({ name: "avogadro3d-sidecar" })).toBe(
      'handshake has an unexpected commit response (result.engine.name must be "avogadro3d-wasm", not "avogadro3d-sidecar")'
    );
    expect(problem({ version: "protocol-scout" })).toBe(
      'handshake has an unexpected commit response (result.engine.version must be "engine3d-module-1", not "protocol-scout")'
    );
    expect(problem({ sourceCommit: "0".repeat(40) })).toBe(
      `handshake has an unexpected commit response (result.engine.sourceCommit must be "${commit}", not "${"0".repeat(40)}")`
    );
  });

  it("reports a missing ready event", () => {
    expect(moduleHandshakeProblem(transcript({ ready: false }), commit)).toBe("handshake is missing the ready event");
  });

  it("rejects a line the app would not read as protocol", () => {
    expect(moduleHandshakeProblem(`${transcript()}not json\n`, commit)).toBe(
      "wrote a non-protocol line to stdout (line 6 is not JSON)"
    );
  });

  it("sends the four requests for its own session", () => {
    const requests = moduleHandshakeRequests().trimEnd().split("\n").map((line: string) => JSON.parse(line));
    expect(requests.map((request: Message) => [request.requestId, request.type, request.sessionId])).toEqual([
      ["check-create", "createSession", "module-check"],
      ["check-ping", "ping", "module-check"],
      ["check-commit", "commit", "module-check"],
      ["check-dispose", "dispose", "module-check"]
    ]);
  });
});

describe("checkEngine3dModule", () => {
  const directory = mkdtempSync(join(tmpdir(), "engine3d-module-check-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it("completes the handshake on the vendored module and logs the success line", { timeout: 120_000 }, async () => {
    const lines: string[] = [];
    await expect(checkEngine3dModule({ log: (line: string) => lines.push(line) })).resolves.toBeUndefined();
    expect(lines).toEqual([
      "3D module packages/avogadro3d-adapter/vendor/avogadro3d.wasm: handshake complete " +
      `(UFF, avogadrolibs ${commit}, engine avogadro3d-wasm engine3d-module-1).`
    ]);
  });

  it("gives up on a child that never answers", { timeout: 20_000 }, async () => {
    const started = Date.now();
    await expect(checkEngine3dModule({
      log: () => undefined, timeoutMs: 500, childArgs: ["-e", "setInterval(() => {}, 1000)"]
    })).resolves.toBe("did not finish the handshake within 0.5 s and was stopped");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("leaves no child running after the deadline", { timeout: 20_000 }, async () => {
    // A child that survives the deadline writes this file 1.5 s after it starts.
    const marker = join(directory, "survived");
    const script = "setTimeout(() => require('node:fs').writeFileSync(process.argv[1], 'alive'), 1500);" +
      "setInterval(() => {}, 1000)";
    await checkEngine3dModule({ log: () => undefined, timeoutMs: 500, childArgs: ["-e", script, marker] });
    await new Promise((done) => setTimeout(done, 3_000));
    expect(existsSync(marker)).toBe(false);
  });
});
