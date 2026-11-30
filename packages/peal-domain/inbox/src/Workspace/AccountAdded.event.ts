import * as Domain from "@alchemy.run/domain";
import { ChannelId } from "peal-domain-shared/Channel.id";

/** A workspace's account has its first thread followed: erasing the workspace reaches it. */
export class AccountAdded extends Domain.Event("AccountAdded", { accountId: ChannelId }) {}
