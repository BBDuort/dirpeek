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

export interface LatchCommandOptions {
  readonly kind: "latch";
  readonly directory?: string;
}

export type ParsedCliCommand =
  | { readonly kind: "help" }
  | { readonly kind: "init_help" }
  | { readonly kind: "version" }
  | InitCommandOptions
  | LatchCommandOptions;

export interface CliIo {
  readonly stdin: NodeJS.ReadableStream;
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
  readonly isInteractive: boolean;
}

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
}
