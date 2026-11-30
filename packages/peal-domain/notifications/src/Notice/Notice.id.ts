import * as Schema from "effect/Schema";

/**
 * Names one thing a workspace's members are told, made by the model that
 * tells it from the fact it records, so the same fact always names the same
 * notice: `publishing:settled:<targetId>:<round>`,
 * `social-accounts:rejected:<socialAccountId>:<generation>`. Ids and instants only,
 * never content. It is the `Notice` aggregate's key, and the id of the
 * `IssueNotice` command that asks for it.
 */
export const NoticeId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).pipe(
  Schema.brand("NoticeId"),
);
export type NoticeId = typeof NoticeId.Type;
