import * as Domain from "@alchemy.run/domain";
import { ChannelId } from "peal-domain-shared/Channel.id";

/** The account has no default options in the caller's workspace, or another workspace keeps them. */
export class DefaultsNotFound extends Domain.Rejection(
  "DefaultsNotFound",
  { accountId: ChannelId },
  { httpApiStatus: 404, description: "The account has no default options in the caller's workspace." },
) {}
