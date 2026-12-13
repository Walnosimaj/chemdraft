import type { CommandSpec } from "../../commands";

export type RegisterCoreCommand =
  (definition: CommandSpec, handler?: () => void | Promise<void>) => void;

export type CoreCommandBindingMap = Map<string, { spec: CommandSpec; run: () => Promise<void> }>;
