import {
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealInput,
  PealMarkSvg,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { SamplePost, SampleReviewDecision } from "../../state/WorkspaceData.ts";

export interface ExternalReviewViewOptions<M> {
  readonly commentDrafts: Readonly<Record<string, string>>;
  readonly decisions: readonly SampleReviewDecision[];
  readonly onBackToWorkspace: M;
  readonly onChangeComment: (postId: string, comment: string) => M;
  readonly onChangeReviewerName: (name: string) => M;
  readonly onRecordDecision: (postId: string, decision: "approved" | "changesRequested") => M;
  readonly posts: readonly SamplePost[];
  readonly reviewerName: string;
  readonly token: string;
  readonly workspaceName: string;
}

const decisionLabel: Readonly<Record<SampleReviewDecision["decision"], string>> = {
  approved: "Approved",
  changesRequested: "Changes requested",
  pending: "Awaiting review",
};

const decisionTone: Readonly<
  Record<SampleReviewDecision["decision"], "neutral" | "success" | "yellow">
> = {
  approved: "success",
  changesRequested: "yellow",
  pending: "neutral",
};

/**
 * Zero-login mobile-first `/review/:token` weekly batch approval view.
 * Agency clients can approve or request changes from any phone with zero Peal signup.
 */
export const ExternalReviewView = <M>(h: Html.H<M>, options: ExternalReviewViewOptions<M>) => {
  const reviewPosts = options.posts.filter((post) =>
    options.decisions.some((decision) => decision.postId === post.id),
  );
  const approvedCount = options.decisions.filter((d) => d.decision === "approved").length;
  const totalCount = options.decisions.length;
  const nameValid = options.reviewerName.trim().length > 0;

  return h.div
    .class("min-h-screen bg-zinc-50 px-4 py-8 dark:bg-[#09090b] dark:text-zinc-50")
    .children(
      h.div.class("mx-auto max-w-2xl space-y-5").children(
        h.header
          .class(
            "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none",
          )
          .children(
            h.div
              .class("flex items-center gap-2.5")
              .children(
                PealMarkSvg(h, { idPrefix: "review-header", size: 26 }),
                h.div.children(
                  h.h1
                    .class("text-sm font-medium tracking-[-0.01em] text-zinc-950 dark:text-zinc-50")
                    .children(`${options.workspaceName} — Review`),
                  h.p.class("text-xs text-zinc-500 dark:text-zinc-400").children(options.token),
                ),
              ),
            h.div.class("flex items-center gap-2").children(
              PealBadge(h, {
                label: `${String(approvedCount)} / ${String(totalCount)} approved`,
                tone: approvedCount === totalCount && totalCount > 0 ? "success" : "lavender",
              }),
              PealButton(h, {
                children: ["Workspace"],
                onPress: options.onBackToWorkspace,
                size: "sm",
                variant: "ghost",
              }),
            ),
          ),
        PealCard(h, {
          children: [
            PealInput(h, {
              id: "reviewer-display-name",
              label: "Your name",
              onInput: options.onChangeReviewerName,
              placeholder: "Dana Sterling",
              value: options.reviewerName,
            }),
          ],
          title: "Reviewer",
        }),
        !nameValid &&
          PealCallout(h, {
            body: "Add your name above to approve or request changes.",
            title: "Name required",
            tone: "info",
          }),
        h.div.class("space-y-4").children(
          reviewPosts.map((post) => {
            const decision = options.decisions.find((d) => d.postId === post.id);
            const currentStatus = decision?.decision ?? "pending";
            const commentDraft = options.commentDrafts[post.id] ?? decision?.comment ?? "";

            return PealCard(h, {
              action: [
                PealBadge(h, {
                  label: decisionLabel[currentStatus],
                  tone: decisionTone[currentStatus],
                }),
              ],
              children: [
                h.div.class("space-y-3").children(
                  h.div.class("flex flex-wrap gap-1.5").children(
                    post.platforms.map((platform) =>
                      h.span
                        .key(`rev-${post.id}-${platform}`)
                        .class(
                          `inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${socialPlatformMeta[platform].badgeClass}`,
                        )
                        .children(
                          h.span.class(
                            `h-1.5 w-1.5 rounded-full ${socialPlatformMeta[platform].dotClass}`,
                          ),
                          socialPlatformMeta[platform].label,
                        ),
                    ),
                  ),
                  h.p
                    .class("text-[13px] leading-relaxed text-zinc-800 dark:text-zinc-200")
                    .children(post.text),
                  post.firstComment.length > 0 &&
                    h.p
                      .class(
                        "rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300",
                      )
                      .children(`First comment: ${post.firstComment}`),
                  PealInput(h, {
                    id: `review-note-${post.id}`,
                    label: "Comment",
                    onInput: (value) => options.onChangeComment(post.id, value),
                    placeholder: "Optional feedback...",
                    value: commentDraft,
                  }),
                  decision !== undefined &&
                    decision.reviewerName !== null &&
                    h.p
                      .class("text-xs text-emerald-700 dark:text-emerald-400")
                      .children(
                        `Recorded by ${decision.reviewerName}: ${decisionLabel[decision.decision]}${decision.comment.length > 0 ? ` — "${decision.comment}"` : ""}`,
                      ),
                  h.div.class("flex flex-wrap items-center justify-end gap-2 pt-1").children(
                    PealButton(h, {
                      children: ["Request changes"],
                      disabled: !nameValid,
                      focusableWhenDisabled: true,
                      onPress: options.onRecordDecision(post.id, "changesRequested"),
                      size: "sm",
                      variant: "secondary",
                    }),
                    PealButton(h, {
                      children: ["Approve"],
                      disabled: !nameValid,
                      focusableWhenDisabled: true,
                      onPress: options.onRecordDecision(post.id, "approved"),
                      size: "sm",
                      variant: "primary",
                    }),
                  ),
                ),
              ],
              description: post.scheduledAtLabel,
              key: post.id,
              title: post.title,
            });
          }),
        ),
      ),
    );
};
