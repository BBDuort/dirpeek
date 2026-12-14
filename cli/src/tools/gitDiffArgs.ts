import {
  GIT_COMMIT_DIFF_ARGS,
  GIT_CONFIG_DISABLE_MNEMONIC_PREFIX,
  GIT_CONFIG_DISABLE_NO_PREFIX,
  GIT_DIFF_COMMON_FLAGS,
  GIT_DIFF_NUMSTAT_FLAGS,
  GIT_DIFF_PATCH_FLAGS,
  GIT_FLAG_CACHED,
  GIT_FLAG_CONFIG,
  GIT_FLAG_LITERAL_PATHSPECS,
  GIT_PATH_SEPARATOR,
  ROOT_RELATIVE_PATH,
  ZERO,
} from "../constants.js";

export interface GitDiffQuery {
  readonly staged: boolean;
  readonly baseRef?: string;
  readonly commitHash?: string;
  readonly paths: readonly string[];
}

export function buildGitDiffArgs(query: GitDiffQuery, format: "patch" | "numstat"): string[] {
  const { commitHash, staged, baseRef, paths } = query;
  const args = [
    GIT_FLAG_LITERAL_PATHSPECS,
    GIT_FLAG_CONFIG,
    GIT_CONFIG_DISABLE_MNEMONIC_PREFIX,
    GIT_FLAG_CONFIG,
    GIT_CONFIG_DISABLE_NO_PREFIX,
    ...(commitHash ? GIT_COMMIT_DIFF_ARGS : ["diff"]),
    ...GIT_DIFF_COMMON_FLAGS,
    ...(format === "patch" ? GIT_DIFF_PATCH_FLAGS : GIT_DIFF_NUMSTAT_FLAGS),
  ];
  if (commitHash) {
    args.push(commitHash);
  } else if (staged) {
    args.push(GIT_FLAG_CACHED);
  } else if (baseRef !== undefined) {
    args.push(baseRef);
  }
  args.push(GIT_PATH_SEPARATOR, ...(paths.length > ZERO ? paths : [ROOT_RELATIVE_PATH]));
  return args;
}
