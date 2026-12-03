import type { Grants } from "peal-domain-shared/Grants";
import {
  approvePosts,
  createPosts,
  deletePosts,
  publishPosts,
  readPosts,
  schedulePosts,
  updatePosts,
} from "./Permissions.ts";

const every = [
  readPosts,
  createPosts,
  updatePosts,
  deletePosts,
  schedulePosts,
  approvePosts,
  publishPosts,
];

/**
 * What each role holds of this model's permissions, as the former server's
 * roles gave them: owners, admins and editors every one, contributors
 * write and change drafts, viewers read. Choosing who waits for an
 * approval is `organization:update`, which the access model grants.
 */
export const grants: Grants = {
  owner: every,
  admin: every,
  editor: every,
  contributor: [readPosts, createPosts, updatePosts],
  viewer: [readPosts],
};
