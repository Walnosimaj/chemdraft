import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  armAssistantToolHandoff, disarmAssistantRequestHandoffs, disarmAssistantToolHandoff, getAssistantToolHandoffInvocation
} from "./assistantInvocation";
// The actions as Rust deserializes them (`app_handoff::tests::assistant_binding`).
import actions from "./__fixtures__/assistant-invocation-actions.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const pluginId = "org.chemdraft.handoff.crystalBuilder";
const requestId = "request-one";
const invocationId = "invocation-one";
const input = { pluginId, requestId, invocationId, timeoutMs: 600_000, mcpSessionId: "session-one", mcpRequestId: "7" };
const token = { pluginId, commandId: "assistant:invocation-one", nonce: "0123456789abcdef0123456789abcdef" };

describe("assistant handoff native relay", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });
  afterEach(async () => {
    await disarmAssistantToolHandoff(input);
    vi.useRealTimers();
  });

  it("sends exactly the arm and end actions Rust deserializes", async () => {
    const { phase, ...arm } = actions.arm;
    expect(phase).toBe("arm");
    const armed = { pluginId: arm.pluginId, invocationId: arm.invocationId };
    vi.mocked(invoke).mockResolvedValueOnce(token);
    try {
      await armAssistantToolHandoff(arm);
      expect(invoke).toHaveBeenCalledExactlyOnceWith("app_handoff_assistant_invocation", { action: actions.arm });
      expect(getAssistantToolHandoffInvocation(armed)).toEqual(token);
      vi.mocked(invoke).mockClear();
      await disarmAssistantRequestHandoffs(arm.requestId);
      expect(invoke).toHaveBeenCalledWith("app_handoff_assistant_invocation", { action: actions.endRequest });
      expect(getAssistantToolHandoffInvocation(armed)).toBeUndefined();
    } finally { await disarmAssistantToolHandoff(armed); }
  });

  it("ends the request natively even when no arm token reached the relay", async () => {
    // A tool call of the request may be recorded natively before its arm request is sent.
    await disarmAssistantRequestHandoffs(actions.endRequest.requestId);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("app_handoff_assistant_invocation", { action: actions.endRequest });
  });

  it("resolves the native token only for the armed plugin and invocation", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(token);
    expect(getAssistantToolHandoffInvocation(input)).toBeUndefined();
    await armAssistantToolHandoff(input);
    expect(getAssistantToolHandoffInvocation(input)).toEqual(token);
    expect(getAssistantToolHandoffInvocation({ ...input, invocationId: "another" })).toBeUndefined();
    expect(getAssistantToolHandoffInvocation({ ...input, pluginId: "another" })).toBeUndefined();
    await disarmAssistantToolHandoff(input);
    expect(getAssistantToolHandoffInvocation(input)).toBeUndefined();
    expect(invoke).toHaveBeenLastCalledWith("app_handoff_assistant_invocation", {
      action: { phase: "disarm", invocation: token }
    });
  });

  it("disarms a native token if its request ends while arming is pending", async () => {
    let finishNativeArm!: (value: typeof token) => void;
    vi.mocked(invoke).mockImplementationOnce(() => new Promise(resolve => { finishNativeArm = resolve; }));
    const armed = armAssistantToolHandoff(input);
    const refused = expect(armed).rejects.toThrow("ended");
    const ended = disarmAssistantRequestHandoffs(requestId);
    finishNativeArm(token);
    await ended;
    await refused;
    expect(invoke).toHaveBeenCalledWith("app_handoff_assistant_invocation", { action: { phase: "endRequest", requestId } });
    expect(invoke).toHaveBeenCalledWith("app_handoff_assistant_invocation", { action: { phase: "disarm", invocation: token } });
    expect(getAssistantToolHandoffInvocation(input)).toBeUndefined();
  });

  it("refuses a duplicate relay without forgetting or disarming the original", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(token);
    await armAssistantToolHandoff(input);
    await expect(armAssistantToolHandoff(input)).rejects.toThrow("already armed");
    await vi.advanceTimersByTimeAsync(80_000);
    expect(invoke).toHaveBeenCalledOnce();
    expect(getAssistantToolHandoffInvocation(input)).toEqual(token);
    await disarmAssistantToolHandoff(input);
    expect(getAssistantToolHandoffInvocation(input)).toBeUndefined();
  });
});
