import type { ChildProcess, SpawnOptions } from "node:child_process";
import type { FetchFunction } from "../cli/types.js";

export type CloudflaredSource = "env" | "managed" | "path" | "downloaded";

export type CloudflaredAssetFormat = "binary" | "tgz";

export interface CloudflaredReleaseAsset {
  readonly url: string;
  readonly format: CloudflaredAssetFormat;
  readonly binaryName: string;
}

export interface ResolvedCloudflared {
  readonly binaryPath: string;
  readonly source: CloudflaredSource;
}

export type CloudflaredPathProbe = (
  command: string,
  env: NodeJS.ProcessEnv,
) => Promise<boolean>;

export type CloudflaredTgzExtractor = (
  archivePath: string,
  extractDir: string,
  binaryName: string,
) => Promise<string>;

export interface EnsureCloudflaredOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly arch?: NodeJS.Architecture;
  readonly homeDir?: string;
  readonly configDir?: string;
  readonly fetchImpl?: FetchFunction;
  readonly probeSystemPath?: CloudflaredPathProbe;
  readonly extractTgz?: CloudflaredTgzExtractor;
  readonly downloadTimeoutMs?: number;
  readonly forceUpdate?: boolean;
  readonly onStatus?: (message: string) => void;
}

export type EnsureCloudflaredFunction = (
  options?: EnsureCloudflaredOptions,
) => Promise<ResolvedCloudflared>;

export interface QuickTunnelExitInfo {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderrTail: string;
}

export interface QuickTunnelStartOptions {
  readonly binaryPath: string;
  readonly localBaseUrl: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly startupTimeoutMs?: number;
  readonly shutdownTimeoutMs?: number;
  readonly onUnexpectedExit?: (info: QuickTunnelExitInfo) => void;
}

export interface QuickTunnelHandle {
  readonly publicUrl: string;
  stop(): Promise<void>;
}

export type QuickTunnelRunner = (
  options: QuickTunnelStartOptions,
) => Promise<QuickTunnelHandle>;

export type TunnelSpawnFunction = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;
