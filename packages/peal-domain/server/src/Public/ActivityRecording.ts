import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";

/**
 * Keeps every changing request of the public API in its workspace's
 * activity log, answered or refused, as `<group>.<endpoint>`. Declared once,
 * on the whole public API: a new changing endpoint is recorded without
 * touching its handler.
 */
export class ActivityRecording extends HttpApiMiddleware.Service<ActivityRecording>()("Peal/ActivityRecording") {}
