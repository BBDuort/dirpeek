import type {
  RelayClient,
  RelayClientOptions,
} from "../relay/types.js";
import type {
  EnsureCloudflaredFunction,
  QuickTunnelRunner,
} from "../temp/cloudflaredTypes.js";

export interface DirpeekConfig {
  readonly relayUrl: string;
  readonly secret: string;
  readonly workerName?: string;
  readonly accountId?: string;
}

export interface ResolvedDirpeekConfig extends DirpeekConfig {
  readonly configPath: string;
}

export interface InitCommandOptions {
  readonly kind: "init";
  readonly relayUrl?: string;
  readonly secret?: string;
  readonly generateSecret: boolean;
}

export interface SetupCommandOptions {
  readonly kind: "setup";
  readonly update: boolean;
}

interface WorkspaceOptions {
  readonly directory?: string;
  readonly workspaceName?: string;
}

export interface TempCommandOptions extends WorkspaceOptions {
  readonly kind: "temp";
  readonly reveal: boolean;
}

export interface ServeCommandOptions extends WorkspaceOptions {
  readonly kind: "serve";
  readonly port: number;
  readonly publicUrl?: string;
  readonly sticky: boolean;
  readonly rotate: boolean;
  readonly reveal: boolean;
}

export interface PermaCommandOptions extends WorkspaceOptions {
  readonly kind: "perma";
}

export interface PermaResetCommandOptions {
  readonly kind: "perma_reset";
  readonly yes: boolean;
}

export interface PermaUpdateCommandOptions {
  readonly kind: "perma_update";
}

export interface PermaRotateCommandOptions {
  readonly kind: "perma_rotate";
  readonly yes: boolean;
}

export type UrlCommandMode = "masked" | "copy" | "reveal";

export interface UrlCommandOptions {
  readonly kind: "url";
  readonly mode: UrlCommandMode;
}

export interface LatchCommandOptions extends WorkspaceOptions {
  readonly kind: "latch";
}

export type ParsedCliCommand =
  | { readonly kind: "menu" }
  | { readonly kind: "help" }
  | { readonly kind: "init_help" }
  | { readonly kind: "setup_help" }
  | { readonly kind: "temp_help" }
  | { readonly kind: "serve_help" }
  | { readonly kind: "perma_help" }
  | { readonly kind: "perma_reset_help" }
  | { readonly kind: "perma_update_help" }
  | { readonly kind: "perma_rotate_help" }
  | { readonly kind: "url_help" }
  | { readonly kind: "version" }
  | InitCommandOptions
  | SetupCommandOptions
  | TempCommandOptions
  | ServeCommandOptions
  | PermaCommandOptions
  | PermaResetCommandOptions
  | PermaUpdateCommandOptions
  | PermaRotateCommandOptions
  | UrlCommandOptions;

export interface CliIo {
  readonly stdin: NodeJS.ReadableStream;
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
  readonly isInteractive: boolean;
}

export type WranglerExecutionMode =
  | "capture"
  | "interactive"
  | "stream_capture";

export interface WranglerRunOptions {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly mode: WranglerExecutionMode;
  readonly stdinInput?: string;
  readonly io: CliIo;
}

export interface WranglerRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type WranglerRunner = (
  options: WranglerRunOptions,
) => Promise<WranglerRunResult>;

export interface ClipboardCopyOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
}

export interface ClipboardCopyResult {
  readonly copied: boolean;
}

export type ClipboardCopier = (
  text: string,
  options?: ClipboardCopyOptions,
) => Promise<ClipboardCopyResult>;

export type FetchFunction = typeof fetch;
export type SleepFunction = (ms: number) => Promise<void>;
export type RelayClientFactory = (options: RelayClientOptions) => RelayClient;
export type ConfirmResetFunction = () => Promise<boolean>;
export type ConfirmRotateFunction = () => Promise<boolean>;

export type SignalUnsubscribe = () => void;

export type SignalRegistrar = (
  onSignal: (signal: NodeJS.Signals) => void,
) => SignalUnsubscribe;

export interface CliRunDependencies {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly arch?: NodeJS.Architecture;
  readonly homeDir?: string;
  readonly io?: CliIo;
  readonly registerSignalHandlers?: SignalRegistrar;
  readonly runWrangler?: WranglerRunner;
  readonly createRelayClient?: RelayClientFactory;
  readonly confirmReset?: ConfirmResetFunction;
  readonly confirmRotate?: ConfirmRotateFunction;
  readonly ensureCloudflared?: EnsureCloudflaredFunction;
  readonly startQuickTunnel?: QuickTunnelRunner;
  readonly fetchImpl?: FetchFunction;
  readonly copyToClipboard?: ClipboardCopier;
  readonly generateSecret?: () => string;
  readonly sleep?: SleepFunction;
}
