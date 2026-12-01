import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import type { ShelfState } from "peal-domain-publishing/Saved/Shelf.view";
import { scopeKeyOf } from "peal-domain-publishing/Signature/CreateSignature.command";
import type { Scope } from "peal-domain-publishing/Signature/CreateSignature.command";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { publishingCommand } from "#settings/publishing-command.ts";
import type { Sent } from "#settings/publishing-command.ts";

import type { Signature, SignatureDetails, SignatureScope } from "./draft.ts";

// A workspace's signatures as the publishing model keeps them: their ids
// on the workspace's shelf (`Shelf`), each read from its card
// (`SignatureCard`), and the commands that add, change and remove one. A
// change reads the signatures and the shelf again (`tags:` is the shelf's
// key).

/** What reads a workspace's signatures again once a change lands. */
export const signaturesChanged = (workspaceId: string): readonly string[] => [
  `signatures:${workspaceId}`,
  `tags:${workspaceId}`,
];

/** The scope's default signature by scope, as the shelf lists them. */
export const defaultsOf = (
  shelf: Pick<ShelfState, "defaultSignatures"> | null
): ReadonlyMap<string, string> =>
  new Map(
    (shelf?.defaultSignatures ?? []).map(({ scope, signatureId }) => [
      scope,
      signatureId,
    ])
  );

/** The model's scope as the pages name it: a channel is a social account. */
export const scopeOf = (scope: Scope): SignatureScope => {
  if (scope._tag === "socialAccount") {
    return { _tag: "channel", channelId: scope.socialAccountId };
  }

  return scope._tag === "platform"
    ? { _tag: "platform", platform: scope.platform }
    : { _tag: "workspace" };
};

/** The pages' scope as the model takes it. */
export const modelScopeOf = (scope: SignatureScope): Scope => {
  if (scope._tag === "channel") {
    return {
      _tag: "socialAccount",
      socialAccountId: SocialAccountId.make(scope.channelId),
    };
  }

  return scope._tag === "platform"
    ? { _tag: "platform", platform: scope.platform }
    : { _tag: "workspace" };
};

/** The workspace's signatures, oldest first: one removed meanwhile is left out. */
export const workspaceSignatures = Atom.family((workspaceId: string) => {
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.Shelf.get(WorkspaceId.make(workspaceId), options).pipe(
            Effect.flatMap((shelf) => {
              const defaults = defaultsOf(shelf);

              return Effect.forEach(
                shelf?.signature ?? [],
                (id) =>
                  publishing.SignatureCard.get(
                    SignatureId.make(id),
                    options
                  ).pipe(
                    Effect.map((card): readonly Signature[] =>
                      card?._tag === "Kept"
                        ? [
                            {
                              id,
                              isDefault:
                                defaults.get(scopeKeyOf(card.scope)) === id,
                              name: card.name,
                              scope: scopeOf(card.scope),
                              text: card.text,
                            },
                          ]
                        : []
                    ),
                    Effect.catchTag("SignatureNotFound", () =>
                      Effect.succeed<readonly Signature[]>([])
                    )
                  ),
                { concurrency: 6 }
              );
            }),
            Effect.map((found) => found.flat())
          )
        )
      )
    )
    .pipe(Atom.withReactivity(signaturesChanged(workspaceId)));
});

const signatureCommand = publishingCommand(signaturesChanged);

type Saved = Sent & SignatureDetails & { readonly signatureId: string };

/** Adds a signature under an id of the caller's, so a retry is the same one. */
export const createSignature = signatureCommand(
  (publishing, input: Saved, options) =>
    publishing.CreateSignature(
      {
        isDefault: input.isDefault,
        name: input.name,
        scope: modelScopeOf(input.scope),
        signatureId: SignatureId.make(input.signatureId),
        text: input.text,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Replaces a signature's name, text and scope, and whether it is its scope's default. */
export const updateSignature = signatureCommand(
  (publishing, input: Saved, options) =>
    publishing.ChangeSignature(
      {
        isDefault: input.isDefault,
        name: input.name,
        scope: modelScopeOf(input.scope),
        signatureId: SignatureId.make(input.signatureId),
        text: input.text,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Removes a signature: posts already signed keep their text. */
export const deleteSignature = signatureCommand(
  (publishing, input: Sent & { readonly signatureId: string }, options) =>
    publishing.RemoveSignature(
      { signatureId: SignatureId.make(input.signatureId) },
      options
    )
);
