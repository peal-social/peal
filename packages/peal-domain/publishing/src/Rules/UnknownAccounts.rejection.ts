import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";

/** The post names accounts the workspace has not connected, or that take no posts. */
export class UnknownAccounts extends Domain.Rejection(
  "UnknownAccounts",
  { accountIds: Schema.Array(ChannelId) },
  { httpApiStatus: 422, description: "The post names accounts the workspace has not connected, or that take no posts." },
) {}
