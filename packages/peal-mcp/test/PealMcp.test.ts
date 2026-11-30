import { assert, describe, it } from "@effect/vitest";
import { listing } from "../src/PealMcp.ts";

describe("the MCP tools", () => {
  it("are what an agent needs of each domain, and nothing of the staff's, the server's, a person's own or the agent's", () => {
    const tools = listing();
    assert.deepStrictEqual(
      tools.map((tool) => tool.name).sort(),
      [
        "ads_Account_get",
        "ads_Accounts_ask",
        "ads_Boosts_ask",
        "ads_Campaigns_ask",
        "ads_Details_get",
        "ads_Spending_get",
        "ads_StopBoost_send",
        "analytics_BestTimes_ask",
        "analytics_Comparison_ask",
        "analytics_Days_ask",
        "analytics_PostSnapshots_ask",
        "analytics_Posts_ask",
        "analytics_SocialAccountSnapshots_ask",
        "analytics_Summary_ask",
        "assistant_Progress_get",
        "assistant_Providers_get",
        "audit-logs_List_ask",
        "billing_Standing_get",
        "billing_Usage_get",
        "blogs_CreateArticle_send",
        "blogs_Details_get",
        "blogs_EditArticle_send",
        "blogs_List_ask",
        "blogs_RetryArticle_send",
        "blogs_ScheduleArticle_send",
        "blogs_UnscheduleArticle_send",
        "blogs_UpdateArticle_send",
        "inbox_ArchiveComment_send",
        "inbox_Comments_ask",
        "inbox_Conversations_ask",
        "inbox_Details_get",
        "inbox_Handling_get",
        "inbox_MarkConversationRead_send",
        "inbox_Messages_ask",
        "inbox_OpenComment_send",
        "inbox_ReplyPrivately_send",
        "inbox_ReplyToComment_send",
        "inbox_ReplyToReview_send",
        "inbox_SendMessage_send",
        "inbox_Threads_ask",
        "media_DescribeAsset_send",
        "media_Details_get",
        "media_List_ask",
        "media_Usage_get",
        "publishing_Approvals_get",
        "publishing_CancelPost_send",
        "publishing_ChangeQueue_send",
        "publishing_ChangeSignature_send",
        "publishing_ChangeSocialAccountSet_send",
        "publishing_CreatePost_send",
        "publishing_CreateQueue_send",
        "publishing_CreateSignature_send",
        "publishing_CreateSocialAccountSet_send",
        "publishing_CreateTag_send",
        "publishing_Details_get",
        "publishing_EditPost_send",
        "publishing_List_ask",
        "publishing_PostTagList_get",
        "publishing_RetryTarget_send",
        "publishing_SchedulePost_send",
        "publishing_SendPost_send",
        "publishing_SetCard_get",
        "publishing_SignatureCard_get",
        "publishing_TagCard_get",
        "publishing_TagPost_send",
        "publishing_Timetable_get",
        "publishing_UnschedulePost_send",
        "short-links_ChooseDefault_send",
        "short-links_Clicks_get",
        "short-links_Default_get",
        "short-links_List_ask",
        "social-accounts_Details_get",
        "social-accounts_Roster_get",
        "webhooks_Endpoints_get",
        "webhooks_List_ask",
        "webhooks_ResendDelivery_send",
        "webhooks_SendTest_send",
      ],
    );
  });

  it("mark the command as a change and the reads as read-only", () => {
    const byName = new Map(listing().map((tool) => [tool.name, tool.annotations]));
    assert.deepInclude(byName.get("short-links_ChooseDefault_send"), { readOnlyHint: false, destructiveHint: true });
    assert.deepInclude(byName.get("audit-logs_List_ask"), { readOnlyHint: true, idempotentHint: true });
  });

  it("describe each call in the model's own words", () => {
    const auditLogs = listing().find((tool) => tool.name === "audit-logs_List_ask");
    assert.include(auditLogs?.description ?? "", "Needs audit-logs:read");
  });
});
