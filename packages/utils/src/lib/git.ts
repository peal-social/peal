interface GitExecResult {
  /** `null` when a signal ended the process. */
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

export const normalizeRepoPath = (raw: string): string =>
  raw.trim().replaceAll("\\", "/").replace(/^\.\//u, "");

/** Runs a git command in `rootDir` and returns trimmed stdout/stderr with exit code. */
export const runGit = (
  rootDir: string,
  args: readonly string[]
): GitExecResult => {
  const proc = Bun.spawnSync(["git", ...args], {
    cwd: rootDir,
    stderr: "pipe",
    stdout: "pipe",
  });

  return {
    exitCode: proc.exitCode,
    stderr: new TextDecoder().decode(proc.stderr).trim(),
    stdout: new TextDecoder().decode(proc.stdout).trim(),
  };
};

/** Runs a git command in `rootDir`, returning trimmed stdout or `""` on failure. */
export const runGitStdout = (
  rootDir: string,
  args: readonly string[]
): string => {
  const result = runGit(rootDir, args);

  return result.exitCode === 0 ? result.stdout : "";
};
