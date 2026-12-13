export interface DirpeekConfig {
  readonly relayUrl: string;
  readonly secret: string;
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
}

export type UrlCommandMode = "masked" | "copy" | "reveal";

export interface UrlCommandOptions {
  readonly kind: "url";
  readonly mode: UrlCommandMode;
}

export interface LatchCommandOptions {
  readonly kind: "latch";
  readonly directory?: string;
}

export type ParsedCliCommand =
  | { readonly kind: "help" }
  | { readonly kind: "init_help" }
  | { readonly kind: "setup_help" }
  | { readonly kind: "url_help" }
  | { readonly kind: "version" }
  | InitCommandOptions
  | SetupCommandOptions
  | UrlCommandOptions
  | LatchCommandOptions;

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

export type SignalUnsubscribe = () => void;

export type SignalRegistrar = (
  onSignal: (signal: NodeJS.Signals) => void,
) => SignalUnsubscribe;

export interface CliRunDependencies {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
  readonly io?: CliIo;
  readonly registerSignalHandlers?: SignalRegistrar;
  readonly runWrangler?: WranglerRunner;
  readonly fetchImpl?: FetchFunction;
  readonly copyToClipboard?: ClipboardCopier;
  readonly generateSecret?: () => string;
  readonly sleep?: SleepFunction;
}
