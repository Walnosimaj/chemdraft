import { invoke } from "@tauri-apps/api/core";
import type { AppHandoffMenuInvocation } from "@chemdraft/plugin-host";

interface AssistantHandoff {
  requestId: string;
  token: Promise<AppHandoffMenuInvocation>;
  invocation?: AppHandoffMenuInvocation;
}

const active = new Map<string, AssistantHandoff>();
const command = "app_handoff_assistant_invocation";
const keyFor = (pluginId: string, invocationId: string) => JSON.stringify([pluginId, invocationId]);

/** Called by the trusted host immediately before dispatching a shared tool to its owning worker. Rust arms only
 * when `mcpSessionId` and `mcpRequestId` name the tool call its MCP session recorded for this tool. */
export async function armAssistantToolHandoff(input: {
  pluginId: string; requestId: string; invocationId: string; timeoutMs: number; mcpSessionId: string; mcpRequestId: string;
}): Promise<void> {
  const key = keyFor(input.pluginId, input.invocationId);
  if (active.has(key)) throw new Error("The assistant handoff invocation is already armed.");
  const token = invoke<AppHandoffMenuInvocation>(command, { action: { phase: "arm", ...input } });
  const entry: AssistantHandoff = { requestId: input.requestId, token };
  active.set(key, entry);
  try {
    const invocation = await token;
    if (active.get(key) !== entry) throw new Error("The assistant handoff invocation ended.");
    entry.invocation = Object.freeze(invocation);
  } catch (error) {
    if (active.get(key) === entry) active.delete(key);
    throw error;
  }
}

/** Resolve the native token in the host relay. Only the invocation ID travels through the worker. */
export function getAssistantToolHandoffInvocation(input: {
  pluginId: string; invocationId: string;
}): AppHandoffMenuInvocation | undefined {
  return active.get(keyFor(input.pluginId, input.invocationId))?.invocation;
}

async function disarm(key: string, entry: AssistantHandoff): Promise<void> {
  active.delete(key);
  const invocation = await entry.token.catch(() => undefined);
  if (invocation) await invoke(command, { action: { phase: "disarm", invocation } });
}

export async function disarmAssistantToolHandoff(input: { pluginId: string; invocationId: string }): Promise<void> {
  const key = keyFor(input.pluginId, input.invocationId);
  const entry = active.get(key);
  if (entry) await disarm(key, entry);
}

/** Call when the assistant request ends, including cancellation, while a worker call may be pending. Native ends
 * the request whether or not an arm token reached this relay: its armed handoffs end, and its sessions' unanswered
 * tool calls can no longer back one. */
export async function disarmAssistantRequestHandoffs(requestId: string): Promise<void> {
  const pending = [...active].filter(([, entry]) => entry.requestId === requestId);
  await Promise.all([
    ...pending.map(([key, entry]) => disarm(key, entry)),
    invoke(command, { action: { phase: "endRequest", requestId } })
  ]);
}
