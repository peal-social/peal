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

  return h.div.class("min-h-screen bg-[#fafafa] px-4 py-6").children(
    h.div.class("mx-auto max-w-2xl space-y-5").children(
      h.header
        .class(
          "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3.5 shadow-2xs",
        )
        .children(
          h.div
            .class("flex items-center gap-2.5")
            .children(
              PealMarkSvg(h, { idPrefix: "review-header", size: 28 }),
              h.div.children(
                h.h1
                  .class("text-base font-semibold text-neutral-950")
                  .children(`${options.workspaceName} — Weekly Review`),
                h.p
                  .class("text-xs text-neutral-500")
                  .children(`Zero-login batch link · ${options.token}`),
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
            hint: "Recorded in the immutable agency approval audit trail — no account or password required.",
            id: "reviewer-display-name",
            label: "Your name for the approval log",
            onInput: options.onChangeReviewerName,
            placeholder: "e.g., Dana Sterling (Client CMO)",
            value: options.reviewerName,
          }),
        ],
        description: "Sign off from desktop or mobile in one tap",
        title: "Reviewer identity",
      }),
      !nameValid &&
        PealCallout(h, {
          body: "Enter your display name above to enable 1-tap Approve and Request Changes buttons.",
          title: "Add your name to record sign-off",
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
                h.div
                  .class("flex flex-wrap gap-1.5")
                  .children(
                    post.platforms.map((platform) =>
                      h.span
                        .key(`rev-${post.id}-${platform}`)
                        .class(
                          `inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${socialPlatformMeta[platform].badgeClass}`,
                        )
                        .children(socialPlatformMeta[platform].label),
                    ),
                  ),
                h.p.class("text-sm leading-relaxed text-neutral-900").children(post.text),
                post.firstComment.length > 0 &&
                  h.p
                    .class("rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600")
                    .children(`First comment: ${post.firstComment}`),
                PealInput(h, {
                  id: `review-note-${post.id}`,
                  label: "Optional feedback or copy tweak",
                  onInput: (value) => options.onChangeComment(post.id, value),
                  placeholder: "Looks great, or suggest a quick edit...",
                  value: commentDraft,
                }),
                decision !== undefined &&
                  decision.reviewerName !== null &&
                  h.p
                    .class("text-xs text-emerald-700")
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
                    children: ["Approve post"],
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
