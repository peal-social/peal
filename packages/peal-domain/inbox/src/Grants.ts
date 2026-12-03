import type { Grants } from "peal-domain-shared/Grants";
import {
  manageMessages,
  readInbox,
  readMessages,
  replyInInbox,
  sendMessages,
} from "./Permissions.ts";

/**
 * What each role holds of the inbox's permissions, as the former server's
 * roles gave the `engagement:*` ones: everyone reads comments, editors and
 * above answer them and read and send messages. The two switches were
 * `channel:connect` (owners and admins) and `organization:secure` (owners):
 * here one permission, for owners and admins.
 */
export const grants: Grants = {
  owner: [readInbox, replyInInbox, readMessages, sendMessages, manageMessages],
  admin: [readInbox, replyInInbox, readMessages, sendMessages, manageMessages],
  editor: [readInbox, replyInInbox, readMessages, sendMessages],
  contributor: [readInbox],
  viewer: [readInbox],
};
