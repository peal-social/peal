// Small async & subprocess helpers shared by `verify.ts`, `mutate-diff.ts`, and `local-pre-push.ts`.

interface SpawnCaptureResult {
  readonly exitCode: number;
  readonly output: string;
}

export const spawnCapture = async (options: {
  readonly cmd: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}): Promise<SpawnCaptureResult> => {
  const proc = Bun.spawn([...options.cmd], {
    cwd: options.cwd,
    env: options.env,
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return {
    exitCode,
    output: `${stdout}\n${stderr}`.trim(),
  };
};

export const runBounded = async <T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> => {
  const results = new Map<number, R>();
  let cursor = 0;

  const worker = async (): Promise<void> => {
    const index = cursor;

    if (index >= items.length) {
      return;
    }

    cursor += 1;
    const item = items[index];

    if (item !== undefined) {
      results.set(index, await fn(item, index));
    }

    await worker();
  };

  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      await worker();
    })
  );

  const ordered: R[] = [];

  for (let idx = 0; idx < items.length; idx += 1) {
    const value = results.get(idx);

    if (value !== undefined) {
      ordered.push(value);
    }
  }

  return ordered;
};
