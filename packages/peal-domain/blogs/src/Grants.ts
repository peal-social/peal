import type { Grants } from "peal-domain-shared/Grants";
import {
  changeLiveArticles,
  createArticles,
  deleteArticles,
  readArticles,
  scheduleArticles,
  updateArticles,
} from "./Permissions.ts";

const every = [
  readArticles,
  createArticles,
  updateArticles,
  deleteArticles,
  scheduleArticles,
  changeLiveArticles,
];

/**
 * What each role holds of the permissions this model checks: the posts'
 * own, as the publishing model grants them (owners, admins and editors
 * every one, contributors write and change drafts, viewers read). Joined
 * with the others, it changes nothing the publishing model's do not give.
 */
export const grants: Grants = {
  owner: every,
  admin: every,
  editor: every,
  contributor: [readArticles, createArticles, updateArticles],
  viewer: [readArticles],
};
