export class CliUsageError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export class CliConfigError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "CliConfigError";
  }
}
