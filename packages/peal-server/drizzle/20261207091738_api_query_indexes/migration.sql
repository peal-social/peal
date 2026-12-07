DROP INDEX "short_links"."links_post_id";--> statement-breakpoint
DROP INDEX "short_links"."links_social_account_id";--> statement-breakpoint
DROP INDEX "inbox"."broadcast_recipients_status";--> statement-breakpoint
DROP INDEX "inbox"."broadcast_recipients_workspace";--> statement-breakpoint
DROP INDEX "inbox"."comments_workspace";--> statement-breakpoint
DROP INDEX "inbox"."contacts_workspace_updated";--> statement-breakpoint
DROP INDEX "short_links"."links_workspace_newest";--> statement-breakpoint
CREATE INDEX "links_workspace_newest" ON "short_links"."links" ("workspace_id","created_at" DESC,"code" DESC);--> statement-breakpoint
DROP INDEX "audit_logs"."logs_workspace_newest";--> statement-breakpoint
CREATE INDEX "logs_workspace_newest" ON "audit_logs"."logs" ("workspace_id","occurred_at" DESC,"id" DESC);--> statement-breakpoint
DROP INDEX "audit_logs"."logs_workspace_action";--> statement-breakpoint
CREATE INDEX "logs_workspace_action" ON "audit_logs"."logs" ("workspace_id","action","occurred_at" DESC,"id" DESC);--> statement-breakpoint
DROP INDEX "audit_logs"."logs_workspace_actor";--> statement-breakpoint
CREATE INDEX "logs_workspace_actor" ON "audit_logs"."logs" ("workspace_id","actor_id","occurred_at" DESC,"id" DESC);--> statement-breakpoint
DROP INDEX "audit_logs"."staff_entries_newest";--> statement-breakpoint
CREATE INDEX "staff_entries_newest" ON "audit_logs"."staff_entries" ("occurred_at" DESC,"id" DESC);--> statement-breakpoint
DROP INDEX "audit_logs"."staff_entries_staff";--> statement-breakpoint
CREATE INDEX "staff_entries_staff" ON "audit_logs"."staff_entries" ("staff_id","occurred_at" DESC,"id" DESC);--> statement-breakpoint
DROP INDEX "media"."assets_workspace_newest";--> statement-breakpoint
CREATE INDEX "assets_workspace_newest" ON "media"."assets" ("workspace_id","created_at" DESC,"asset_id" DESC);--> statement-breakpoint
DROP INDEX "publishing"."posts_workspace_newest";--> statement-breakpoint
CREATE INDEX "posts_workspace_newest" ON "publishing"."posts" ("workspace_id","created_at" DESC,"post_id" DESC);--> statement-breakpoint
DROP INDEX "legal"."connections_user";--> statement-breakpoint
CREATE INDEX "connections_user" ON "legal"."connections" ("user_id","at" DESC,"id" DESC);--> statement-breakpoint
DROP INDEX "legal"."requests_newest";--> statement-breakpoint
CREATE INDEX "requests_newest" ON "legal"."requests" ("answered_at" DESC,"request_id" DESC);--> statement-breakpoint
DROP INDEX "notifications"."readers_user_newest";--> statement-breakpoint
CREATE INDEX "readers_user_newest" ON "notifications"."readers" ("user_id","issued_at" DESC,"notice_id" DESC);--> statement-breakpoint
DROP INDEX "webhooks"."deliveries_workspace_newest";--> statement-breakpoint
CREATE INDEX "deliveries_workspace_newest" ON "webhooks"."deliveries" ("workspace_id","created_at" DESC,"delivery_id" DESC);--> statement-breakpoint
DROP INDEX "ads"."boosts_workspace_newest";--> statement-breakpoint
CREATE INDEX "boosts_workspace_newest" ON "ads"."boosts" ("workspace_id","requested_at" DESC,"boost_id" DESC);--> statement-breakpoint
DROP INDEX "blogs"."articles_workspace_newest";--> statement-breakpoint
CREATE INDEX "articles_workspace_newest" ON "blogs"."articles" ("workspace_id","created_at" DESC,"article_id" DESC);--> statement-breakpoint
DROP INDEX "analytics"."posts_social_account_published";--> statement-breakpoint
CREATE INDEX "posts_social_account_published" ON "analytics"."posts" ("social_account_id","published_at","target_id");--> statement-breakpoint
DROP INDEX "inbox"."comments_thread_newest";--> statement-breakpoint
CREATE INDEX "comments_thread_newest" ON "inbox"."comments" ("thread_id","written_at" DESC,"comment_id" DESC);--> statement-breakpoint
DROP INDEX "inbox"."conversations_workspace_latest";--> statement-breakpoint
CREATE INDEX "conversations_workspace_latest" ON "inbox"."conversations" ("workspace_id","last_message_at" DESC,"conversation_id" DESC);--> statement-breakpoint
DROP INDEX "inbox"."matches_latest";--> statement-breakpoint
CREATE INDEX "matches_latest" ON "inbox"."matches" ("automation_id","at" DESC,"comment_id" DESC);--> statement-breakpoint
DROP INDEX "inbox"."messages_latest";--> statement-breakpoint
CREATE INDEX "messages_latest" ON "inbox"."messages" ("conversation_id","sent_at" DESC,"platform_message_id" DESC);--> statement-breakpoint
DROP INDEX "inbox"."threads_due";--> statement-breakpoint
CREATE INDEX "threads_due" ON "inbox"."threads" ("next_read_at") WHERE "next_read_at" is not null;--> statement-breakpoint
DROP INDEX "inbox"."threads_workspace_newest";--> statement-breakpoint
CREATE INDEX "threads_workspace_newest" ON "inbox"."threads" ("workspace_id","published_at" DESC,"thread_id" DESC);--> statement-breakpoint
DROP INDEX "auth"."storage_expires_at";--> statement-breakpoint
CREATE INDEX "storage_expires_at" ON "auth"."storage" ("expires_at") WHERE "expires_at" is not null;--> statement-breakpoint
DROP INDEX "inbox"."automation_misses_latest";--> statement-breakpoint
CREATE INDEX "automation_misses_latest" ON "inbox"."automation_misses" ("automation_id","at" DESC,"comment_id" DESC);--> statement-breakpoint
DROP INDEX "inbox"."matches_status";--> statement-breakpoint
CREATE INDEX "matches_status" ON "inbox"."matches" ("automation_id","status","at" DESC,"comment_id" DESC);--> statement-breakpoint
DROP INDEX "ads"."staged_changes_workspace";--> statement-breakpoint
CREATE INDEX "staged_changes_workspace" ON "ads"."staged_changes" ("workspace_id","created_at" DESC);--> statement-breakpoint
DROP INDEX "inbox"."mentions_workspace_newest";--> statement-breakpoint
CREATE INDEX "mentions_workspace_newest" ON "inbox"."mentions" ("workspace_id","mentioned_at" DESC,"mention_id" DESC);--> statement-breakpoint
DROP INDEX "inbox"."broadcasts_workspace_newest";--> statement-breakpoint
CREATE INDEX "broadcasts_workspace_newest" ON "inbox"."broadcasts" ("workspace_id","created_at" DESC,"broadcast_id" DESC);--> statement-breakpoint
DROP INDEX "inbox"."broadcasts_scheduled";--> statement-breakpoint
CREATE INDEX "broadcasts_scheduled" ON "inbox"."broadcasts" ("scheduled_at") WHERE "status" = 'scheduled';--> statement-breakpoint
DROP INDEX "automations"."automations_actions_workspace_newest";--> statement-breakpoint
CREATE INDEX "automations_actions_workspace_newest" ON "automations"."actions" ("workspace_id","executed_at" DESC,"action_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_checks_automation_newest";--> statement-breakpoint
CREATE INDEX "automations_checks_automation_newest" ON "automations"."checks" ("workspace_id","automation_id","checked_at" DESC,"check_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_rules_workspace_created";--> statement-breakpoint
CREATE INDEX "automations_rules_workspace_created" ON "automations"."rules" ("workspace_id","created_at" DESC,"automation_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_runs_automation_newest";--> statement-breakpoint
CREATE INDEX "automations_runs_automation_newest" ON "automations"."runs" ("workspace_id","automation_id","started_at" DESC,"run_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_enrollments_sequence_newest";--> statement-breakpoint
CREATE INDEX "automations_enrollments_sequence_newest" ON "automations"."enrollments" ("workspace_id","sequence_id","enrolled_at" DESC,"enrollment_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_sequences_workspace_newest";--> statement-breakpoint
CREATE INDEX "automations_sequences_workspace_newest" ON "automations"."sequences" ("workspace_id","created_at" DESC,"sequence_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_wf_exec_workflow_newest";--> statement-breakpoint
CREATE INDEX "automations_wf_exec_workflow_newest" ON "automations"."workflow_executions" ("workspace_id","workflow_id","started_at" DESC,"execution_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_workflows_workspace_newest";--> statement-breakpoint
CREATE INDEX "automations_workflows_workspace_newest" ON "automations"."workflows" ("workspace_id","created_at" DESC,"workflow_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_ad_rule_activity_workspace_newest";--> statement-breakpoint
CREATE INDEX "automations_ad_rule_activity_workspace_newest" ON "automations"."ad_rule_activity" ("workspace_id","executed_at" DESC,"activity_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_ad_rules_workspace_created";--> statement-breakpoint
CREATE INDEX "automations_ad_rules_workspace_created" ON "automations"."ad_rules" ("workspace_id","created_at" DESC,"rule_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_approvals_automation_newest";--> statement-breakpoint
CREATE INDEX "automations_approvals_automation_newest" ON "automations"."approvals" ("workspace_id","automation_id","created_at" DESC,"approval_id" DESC);--> statement-breakpoint
DROP INDEX "automations"."automations_templates_workspace_newest";--> statement-breakpoint
CREATE INDEX "automations_templates_workspace_newest" ON "automations"."templates" ("workspace_id","created_at" DESC,"template_id" DESC);--> statement-breakpoint
CREATE INDEX "links_workspace_post_newest" ON "short_links"."links" ("workspace_id","post_id","created_at" DESC,"code" DESC);--> statement-breakpoint
CREATE INDEX "links_workspace_social_account_newest" ON "short_links"."links" ("workspace_id","social_account_id","created_at" DESC,"code" DESC);--> statement-breakpoint
CREATE INDEX "tokens_platform_account_gen" ON "social_accounts"."tokens" ("platform","account_id","generation" DESC);--> statement-breakpoint
CREATE INDEX "assets_workspace_status_newest" ON "media"."assets" ("workspace_id","status","created_at" DESC,"asset_id" DESC);--> statement-breakpoint
CREATE INDEX "posts_workspace_status_newest" ON "publishing"."posts" ("workspace_id","status","created_at" DESC,"post_id" DESC);--> statement-breakpoint
CREATE INDEX "posts_workspace_queue_newest" ON "publishing"."posts" ("workspace_id","queue_id","created_at" DESC,"post_id" DESC) WHERE "queue_id" is not null;--> statement-breakpoint
CREATE INDEX "readers_user_unread" ON "notifications"."readers" ("user_id","issued_at" DESC,"notice_id" DESC) WHERE "read" = false;--> statement-breakpoint
CREATE INDEX "deliveries_workspace_endpoint_newest" ON "webhooks"."deliveries" ("workspace_id","endpoint_id","created_at" DESC,"delivery_id" DESC);--> statement-breakpoint
CREATE INDEX "deliveries_workspace_status_newest" ON "webhooks"."deliveries" ("workspace_id","status","created_at" DESC,"delivery_id" DESC);--> statement-breakpoint
CREATE INDEX "deliveries_workspace_resource_newest" ON "webhooks"."deliveries" ("workspace_id","resource_id","created_at" DESC,"delivery_id" DESC);--> statement-breakpoint
CREATE INDEX "header_values_unsettled" ON "webhooks"."header_values" ("created_at") WHERE "version" is null;--> statement-breakpoint
CREATE INDEX "signing_secrets_unsettled" ON "webhooks"."signing_secrets" ("created_at") WHERE "version" is null;--> statement-breakpoint
CREATE INDEX "accounts_connection" ON "ads"."accounts" ("connection_id");--> statement-breakpoint
CREATE INDEX "boosts_workspace_post_newest" ON "ads"."boosts" ("workspace_id","post_id","requested_at" DESC,"boost_id" DESC);--> statement-breakpoint
CREATE INDEX "boosts_workspace_account_newest" ON "ads"."boosts" ("workspace_id","ad_account_id","requested_at" DESC,"boost_id" DESC);--> statement-breakpoint
CREATE INDEX "listings_connection_taken" ON "ads"."listings" ("connection_id","taken_at");--> statement-breakpoint
CREATE INDEX "listings_workspace_taken" ON "ads"."listings" ("workspace_id","taken_at");--> statement-breakpoint
CREATE INDEX "listings_network_taken" ON "ads"."listings" ("network","taken_at");--> statement-breakpoint
CREATE INDEX "automations_actions_automation_newest" ON "automations"."actions" ("workspace_id","automation_id","executed_at" DESC,"action_id" DESC);--> statement-breakpoint
CREATE INDEX "automations_ad_rule_activity_rule_newest" ON "automations"."ad_rule_activity" ("workspace_id","rule_id","executed_at" DESC,"activity_id" DESC);--> statement-breakpoint
CREATE INDEX "automations_ad_rule_activity_account_newest" ON "automations"."ad_rule_activity" ("workspace_id","ad_account_id","executed_at" DESC,"activity_id" DESC);--> statement-breakpoint
CREATE INDEX "automations_approvals_workspace_newest" ON "automations"."approvals" ("workspace_id","created_at" DESC,"approval_id" DESC);--> statement-breakpoint
CREATE INDEX "automations_wf_exec_events_workspace" ON "automations"."workflow_execution_events" ("workspace_id");--> statement-breakpoint
CREATE INDEX "articles_workspace_status_newest" ON "blogs"."articles" ("workspace_id","status","created_at" DESC,"article_id" DESC);--> statement-breakpoint
CREATE INDEX "articles_workspace_social_account_newest" ON "blogs"."articles" ("workspace_id","social_account_id","created_at" DESC,"article_id" DESC);--> statement-breakpoint
CREATE INDEX "days_day" ON "analytics"."days" ("day");--> statement-breakpoint
CREATE INDEX "posts_published_at" ON "analytics"."posts" ("published_at");--> statement-breakpoint
CREATE INDEX "reads_day" ON "analytics"."reads" ("day");--> statement-breakpoint
CREATE INDEX "social_accounts_platform" ON "analytics"."social_accounts" ("platform");--> statement-breakpoint
CREATE INDEX "broadcast_recipients_broadcast_newest" ON "inbox"."broadcast_recipients" ("workspace_id","broadcast_id","created_at" DESC,"contact_id" DESC);--> statement-breakpoint
CREATE INDEX "broadcast_recipients_broadcast_status_newest" ON "inbox"."broadcast_recipients" ("broadcast_id","status","created_at" DESC,"contact_id" DESC);--> statement-breakpoint
CREATE INDEX "broadcast_recipients_sending_stale" ON "inbox"."broadcast_recipients" ("updated_at") WHERE "status" = 'sending';--> statement-breakpoint
CREATE INDEX "broadcasts_sending_stale" ON "inbox"."broadcasts" ("updated_at") WHERE "status" = 'sending';--> statement-breakpoint
CREATE INDEX "comments_thread_own_parent" ON "inbox"."comments" ("thread_id","parent_id") WHERE "from_social_account" = true;--> statement-breakpoint
CREATE INDEX "comments_workspace_written" ON "inbox"."comments" ("workspace_id","written_at");--> statement-breakpoint
CREATE INDEX "contacts_workspace_activity" ON "inbox"."contacts" ("workspace_id",coalesce("last_interaction_at", "created_at") desc,"contact_id" DESC);--> statement-breakpoint
CREATE INDEX "contacts_tags_gin" ON "inbox"."contacts" USING gin ("tags");--> statement-breakpoint
CREATE INDEX "conversations_workspace_unread" ON "inbox"."conversations" ("workspace_id","last_message_at" DESC,"conversation_id" DESC) WHERE "status" = 'active' and "last_from_others_at" is not null and ("read_at" is null or "read_at" < "last_from_others_at");--> statement-breakpoint
CREATE INDEX "conversations_last_message_at" ON "inbox"."conversations" ("last_message_at");--> statement-breakpoint
CREATE INDEX "review_doubts_review" ON "inbox"."review_doubts" ("review_id");--> statement-breakpoint
CREATE INDEX "reviews_workspace_newest" ON "inbox"."reviews" ("workspace_id","updated_at" DESC,"review_id" DESC);--> statement-breakpoint
CREATE INDEX "threads_workspace_post" ON "inbox"."threads" ("workspace_id","post_id") WHERE "post_id" is not null;