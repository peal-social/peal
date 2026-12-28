import { nextOpaqueId } from "./OpaqueId.ts";

interface OpenRequest {
  readonly key: string;
  /** How many of these requests still wait for an answer. */
  waiting: number;
}

const openRequests = new Map<string, OpenRequest>();

/**
 * Whether the server may have done the work all the same, or still be at it: it never answered, broke
 * halfway, or said that the first request isn't finished.
 */
const isUnsettled = (status: number): boolean => status === 0 || status === 409 || status >= 500;

/**
 * Sends a request with an `Idempotency-Key` that names what the person wants done. The same request
 * sent again while the first is open, by a second click, carries the same key, and so does one sent
 * again after an answer that got lost. The server then does the work once. Once a request is
 * answered, the next one like it is a new wish and gets a key of its own.
 */
export const sendKeyed = async <Answer extends { readonly ok: boolean; readonly status?: number }>(
  request: { readonly body: unknown; readonly method: string; readonly path: string },
  send: (key: string) => Promise<Answer>,
): Promise<Answer> => {
  const wish = JSON.stringify([request.method, request.path, request.body ?? null]);
  const open = openRequests.get(wish) ?? { key: nextOpaqueId("req"), waiting: 0 };
  openRequests.set(wish, open);
  open.waiting += 1;

  const answer = await send(open.key).finally(() => {
    open.waiting -= 1;
  });
  if (open.waiting === 0 && (answer.ok || !isUnsettled(answer.status ?? 0))) {
    openRequests.delete(wish);
  }

  return answer;
};
