export type SecurityErrorCode =
  | "PATH_TRAVERSAL"
  | "SYMLINK_ESCAPE"
  | "SECRET_DENIED"
  | "IGNORED_PATH"
  | "BINARY_FILE"
  | "NOT_FOUND"
  | "NOT_A_FILE"
  | "NOT_A_DIRECTORY"
  | "FILE_TOO_LARGE";

export class SecurityFenceError extends Error {
  public readonly code: SecurityErrorCode;
  public readonly targetPath: string;

  public constructor(code: SecurityErrorCode, message: string, targetPath: string) {
    super(message);
    this.name = "SecurityFenceError";
    this.code = code;
    this.targetPath = targetPath;
  }
}

export class InvalidParamsError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "InvalidParamsError";
  }
}

export class ToolExecutionError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "ToolExecutionError";
  }
}
