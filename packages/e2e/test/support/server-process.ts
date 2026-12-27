import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const START_DEADLINE_MS = 30_000;

const findFreePort = async (): Promise<number> => {
  const probe = Bun.serve({ fetch: () => new Response(), port: 0 });
  const { port } = probe;
  await probe.stop(true);

  if (port === undefined) {
    throw new Error("No free port");
  }

  return port;
};

const isHealthy = async (origin: string): Promise<boolean> => {
  try {
    const { ok } = await fetch(`${origin}/healthz`);

    return ok;
  } catch {
    return false;
  }
};

/** Starts the real server on a free port, with an in-memory store unless `settings` say otherwise. */
export const startServer = async (
  settings: Readonly<Record<string, string>> = {}
) => {
  const port = await findFreePort();
  const origin = `http://127.0.0.1:${String(port)}`;

  const child = Bun.spawn([process.execPath, "packages/server/src/main.ts"], {
    cwd: repoRoot,
    // Only these: a developer's own settings must not reach the server.
    env: {
      HOST: "127.0.0.1",
      PATH: process.env["PATH"] ?? "",
      PEAL_API_URL: origin,
      PEAL_APP_DIST_DIR: path.join(repoRoot, "packages/app/dist"),
      PEAL_APP_URL: origin,
      PORT: String(port),
      ...settings,
    },
    stderr: "inherit",
    stdout: "ignore",
  });

  const deadline = performance.now() + START_DEADLINE_MS;

  const waitUntilHealthy = async (): Promise<void> => {
    if (child.exitCode !== null || performance.now() > deadline) {
      child.kill();
      throw new Error("The server did not start");
    }

    if (await isHealthy(origin)) {
      return;
    }

    await Bun.sleep(100);
    await waitUntilHealthy();
  };

  await waitUntilHealthy();

  return { child, origin };
};
