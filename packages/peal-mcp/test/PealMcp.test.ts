import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { assert, describe, it } from "@effect/vitest";
import { listing } from "../src/PealMcp.ts";

describe("the MCP tools", () => {
  it("are what an agent needs of each domain, and nothing of the staff's, the server's, a person's own or the agent's", () => {
    const tools = listing();
    assert.deepStrictEqual(
      tools.map((tool) => tool.name).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      [
        "ads_AccountInsights_ask",
        "ads_Account_get",
        "ads_Accounts_ask",
        "ads_Boosts_ask",
        "ads_CampaignInsights_ask",
        "ads_Campaigns_ask",
        "ads_Details_get",
        "ads_Networks_ask",
        "ads_PauseBoost_send",
        "ads_PostInsights_ask",
        "ads_Spending_get",
        "ads_StopBoost_send",
        "analytics_BestTimes_ask",
        "analytics_Comparison_ask",
        "analytics_ContentDecay_ask",
        "analytics_CountedPlatforms_ask",
        "analytics_Days_ask",
        "analytics_Delta_ask",
        "analytics_Engagement_ask",
        "analytics_PostSnapshots_ask",
        "analytics_PostTimeline_ask",
        "analytics_PostingFrequency_ask",
        "analytics_Posts_ask",
        "analytics_SocialAccountSnapshots_ask",
        "analytics_Summary_ask",
        "assistant_Progress_get",
        "assistant_Providers_get",
        "audit-logs_List_ask",
        "automations_ActivateAdRule_send",
        "automations_ActivateAutomation_send",
        "automations_ActivateSequence_send",
        "automations_ActivateWorkflow_send",
        "automations_AdRuleDetails_get",
        "automations_ApprovalDetails_get",
        "automations_AutomationDetails_get",
        "automations_CreateAdRule_send",
        "automations_CreateAutomation_send",
        "automations_CreateSequence_send",
        "automations_CreateWorkflow_send",
        "automations_EnrollContact_send",
        "automations_ListActions_ask",
        "automations_ListAdRules_ask",
        "automations_ListApprovals_ask",
        "automations_ListAutomations_ask",
        "automations_ListChecks_ask",
        "automations_ListEnrollments_ask",
        "automations_ListRuns_ask",
        "automations_ListSequences_ask",
        "automations_ListWorkflows_ask",
        "automations_PauseAdRule_send",
        "automations_PauseAutomation_send",
        "automations_PauseSequence_send",
        "automations_PauseWorkflow_send",
        "automations_RestoreWorkflowVersion_send",
        "automations_RunDetails_get",
        "automations_SequenceDetails_get",
        "automations_UnenrollContact_send",
        "automations_UpdateAdRule_send",
        "automations_UpdateAutomation_send",
        "automations_UpdateSequence_send",
        "automations_UpdateWorkflow_send",
        "automations_WorkflowDetails_get",
        "automations_WorkspaceControls_get",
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
        "inbox_Abilities_ask",
        "inbox_ArchiveComment_send",
        "inbox_ArchiveReview_send",
        "inbox_Automations_ask",
        "inbox_CommentOnPost_send",
        "inbox_Comments_ask",
        "inbox_Conversations_ask",
        "inbox_Details_get",
        "inbox_Handling_get",
        "inbox_MarkConversationRead_send",
        "inbox_Messages_ask",
        "inbox_ModerateComment_send",
        "inbox_OpenComment_send",
        "inbox_OpenReview_send",
        "inbox_PinComment_send",
        "inbox_ReactToComment_send",
        "inbox_ReactToPost_send",
        "inbox_ReplyPrivately_send",
        "inbox_ReplyToComment_send",
        "inbox_ReplyToReview_send",
        "inbox_Reviews_ask",
        "inbox_SendMessage_send",
        "inbox_ThreadHandling_get",
        "inbox_Threads_ask",
        "inbox_UnreadCount_ask",
        "media_DescribeAsset_send",
        "media_Details_get",
        "media_List_ask",
        "media_Usage_get",
        "publishing_Abilities_ask",
        "publishing_ApprovalHistory_get",
        "publishing_Approvals_get",
        "publishing_CancelPost_send",
        "publishing_ChangeQueue_send",
        "publishing_ChangeSignature_send",
        "publishing_ChangeSocialAccountSet_send",
        "publishing_CopyPost_send",
        "publishing_CreatePost_send",
        "publishing_CreateQueue_send",
        "publishing_CreateSignature_send",
        "publishing_CreateSocialAccountSet_send",
        "publishing_CreateTag_send",
        "publishing_Details_get",
        "publishing_EditPost_send",
        "publishing_List_ask",
        "publishing_Lookup_ask",
        "publishing_PostAttempts_get",
        "publishing_PostChanges_get",
        "publishing_PostTagList_get",
        "publishing_ReshuffleQueue_send",
        "publishing_RetryTarget_send",
        "publishing_ReviewThreads_get",
        "publishing_RevisePost_send",
        "publishing_SchedulePost_send",
        "publishing_SendPost_send",
        "publishing_SetCard_get",
        "publishing_Shelf_get",
        "publishing_SignatureCard_get",
        "publishing_TagCard_get",
        "publishing_TagPost_send",
        "publishing_Timetable_get",
        "publishing_UnschedulePost_send",
        "publishing_Validation_ask",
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
        "webhooks_Standing_get",
      ],
    );
  });

  it("mark the command as a change and the reads as read-only", () => {
    const byName = new Map(listing().map((tool) => [tool.name, tool.annotations]));
    assert.deepInclude(byName.get("short-links_ChooseDefault_send"), {
      readOnlyHint: false,
      destructiveHint: true,
    });
    assert.deepInclude(byName.get("audit-logs_List_ask"), {
      readOnlyHint: true,
      idempotentHint: true,
    });
  });

  it("describe each call in the model's own words", () => {
    const auditLogs = listing().find((tool) => tool.name === "audit-logs_List_ask");
    assert.include(auditLogs?.description ?? "", "Needs audit-logs:read");
  });

  it("gives every tool annotations and never imports StaffApi, InternalApi, or peal-domain-agent", () => {
    const tools = listing();
    for (const tool of tools) {
      assert.isDefined(tool.annotations, `${tool.name} must declare MCP annotations`);
      assert.isTrue(
        (tool.description ?? "").trim().length > 0,
        `${tool.name} must have a description`,
      );
    }

    const srcDir = path.join(import.meta.dirname, "../src");
    const walk = (dir: string): ReadonlyArray<string> =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(full);
        return entry.name.endsWith(".ts") ? [full] : [];
      });

    for (const file of walk(srcDir)) {
      const source = readFileSync(file, "utf8");
      assert.notMatch(source, /\b(?:StaffApi|InternalApi|peal-domain-agent)\b/u, file);
    }
  });
});
