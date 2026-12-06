/**
 * What staff acting as someone never hold, beside every permission only a
 * person uses (each model's `personOnly`): the former server's 21
 * (`withheldWhileImpersonating`, `workspace/domain/membership.ts` on
 * main), with the inbox's and the webhooks' permissions under their new
 * names. The server's session strips them; the web app offers none of
 * what they reach, so its screens say what the server would answer.
 */
export const withheldWhileActingAs: ReadonlySet<string> = new Set([
  "ads:authorize",
  "ads:manage",
  "ads:spend",
  "apiKey:create",
  "apiKey:delete",
  "apiKey:read",
  "apiKey:update",
  "assistant:configure",
  "billing:manage",
  "social-accounts:connect",
  "inbox:read",
  "inbox:reply",
  "invitation:cancel",
  "invitation:create",
  "member:delete",
  "member:update",
  "messages:read",
  "messages:send",
  "messages:manage",
  "organization:delete",
  "organization:secure",
  "organization:update",
  "partner:manage",
  "post:approve",
  "post:publish",
  "post:schedule",
  "webhooks:manage",
]);
