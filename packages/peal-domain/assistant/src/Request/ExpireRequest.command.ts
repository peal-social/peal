import * as Domain from "@alchemy.run/domain";
import { RequestClosed } from "./CloseRequest.command.ts";
import { RequestId } from "./Request.id.ts";

/**
 * The deadline of an open request, scheduled when it opens: its caller
 * never closed it (its process died while the provider worked). It closes
 * as `expired`, which counts, since the provider may have run it. The old
 * server's uninterruptible finalizer, made durable. Never refused; a
 * closed request records nothing.
 */
export class ExpireRequest extends Domain.Command(
  "ExpireRequest",
  {
    input: { requestId: RequestId },
    events: [RequestClosed],
  },
  { description: "Closes a request nobody closed in time, as expired." },
) {}
