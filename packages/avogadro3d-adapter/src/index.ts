import type { Engine3DCommitResult, Engine3DEnvelope } from "@chemdraft/engine3d-api";

export const AVOGADRO3D_SWITCH_NAMES = [
  "CHEMDRAFT_ENGINE3D_TIMING",
  "CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE",
  "CHEMDRAFT_ENGINE3D_NO_REUSE",
  "CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG"
] as const;

type Avogadro3dSwitchName = typeof AVOGADRO3D_SWITCH_NAMES[number];

export type Avogadro3dSwitches = Partial<Record<Avogadro3dSwitchName, string>>;

interface Avogadro3dEmbindSession {
  handle(line: string): string;
  takeDiagnostics(): string;
  delete(): void;
}

export interface Avogadro3dModule {
  ENV: Record<string, string>;
  Engine3dSession: new () => Avogadro3dEmbindSession;
  buildInfo(): string;
}

export interface Avogadro3dModuleFactoryOptions {
  wasmBinary?: Uint8Array;
  locateFile?: (file: string, scriptDirectory: string) => string;
  preRun?: (module: Avogadro3dModule) => void;
}

export type Avogadro3dModuleFactory = (
  options?: Avogadro3dModuleFactoryOptions
) => Promise<Avogadro3dModule>;

export type Avogadro3dBuildInfo = Engine3DCommitResult["engine"] & Pick<Engine3DEnvelope, "protocolVersion">;

export interface Avogadro3dSession {
  handle(line: string): string[];
  takeDiagnostics(): string;
  buildInfo(): Avogadro3dBuildInfo;
  dispose(): void;
}

export async function createAvogadro3dSession(
  factory: Avogadro3dModuleFactory,
  switches: Avogadro3dSwitches = {}
): Promise<Avogadro3dSession> {
  for (const name of Object.keys(switches)) {
    if (!(AVOGADRO3D_SWITCH_NAMES as readonly string[]).includes(name)) {
      throw new Error(`Unknown Interactive 3D switch: ${name}`);
    }
  }
  const entries = Object.entries(switches).filter((entry): entry is [Avogadro3dSwitchName, string] => entry[1] !== undefined);
  const module = await factory({
    preRun(instance) {
      for (const [name, value] of entries) instance.ENV[name] = value;
    }
  });
  const session = new module.Engine3dSession();
  let disposed = false;
  return {
    handle(line) {
      if (disposed) throw new Error("Interactive 3D session is disposed.");
      const lines = session.handle(line).split("\n");
      if (lines.at(-1) === "") lines.pop();
      return lines;
    },
    takeDiagnostics: () => session.takeDiagnostics(),
    buildInfo: () => JSON.parse(module.buildInfo()) as Avogadro3dBuildInfo,
    dispose() {
      if (disposed) return;
      disposed = true;
      session.delete();
    }
  };
}
