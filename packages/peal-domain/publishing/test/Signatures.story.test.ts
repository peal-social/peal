import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Name, NameFreed, NameInUse, NameTaken } from "../src/Saved/Name.aggregate.ts";
import { nameKeyOf } from "../src/Saved/Name.id.ts";
import { DefaultSignatureChosen, LimitReached, Saved, Shelved, Unshelved } from "../src/Saved/Saved.aggregate.ts";
import { ChangeSignature, SignatureChanged } from "../src/Signature/ChangeSignature.command.ts";
import { CreateSignature, type Scope, SignatureCreated } from "../src/Signature/CreateSignature.command.ts";
import { RemoveSignature, SignatureRemoved } from "../src/Signature/RemoveSignature.command.ts";
import { Signature } from "../src/Signature/Signature.aggregate.ts";
import { SignatureId } from "../src/Signature/Signature.id.ts";
import { SignatureNotFound } from "../src/Signature/SignatureNotFound.rejection.ts";
import { as, mastodon, otherWs, scheduler, story, ws } from "./fixtures.ts";

// Synthetic ids and text only.

const signatureId = SignatureId.make("signature-1");
const other = SignatureId.make("signature-0");
const signature = Signature.ref(signatureId);
const saved = Saved.ref(ws);
const name = (text: string) => Name.ref(nameKeyOf(ws, "signature", text));
const everywhere: Scope = { _tag: "workspace" };
const onMastodon: Scope = { _tag: "platform", platform: "mastodon" };
const onSocialAccount: Scope = { _tag: "socialAccount", socialAccountId: mastodon };
const text = "Written by the synthetic team";
const kept = (scope: Scope = everywhere) =>
  new SignatureCreated({ workspaceId: ws, name: "Sign-off", text, scope });

const create = (over: Partial<{ name: string; isDefault: boolean; scope: Scope }> = {}) =>
  new CreateSignature({
    signatureId,
    workspaceId: ws,
    isDefault: over.isDefault ?? false,
    name: over.name ?? "Sign-off",
    text,
    scope: over.scope ?? everywhere,
  });
const change = (over: Partial<{ name: string; isDefault: boolean; scope: Scope }> = {}) =>
  new ChangeSignature({
    signatureId,
    workspaceId: ws,
    isDefault: over.isDefault ?? false,
    name: over.name ?? "Sign-off",
    text,
    scope: over.scope ?? everywhere,
  });

describe("saving a signature", () => {
  it.effect("a signature takes its name and counts; asked, it is its scope's default in place of another", () =>
    story(
      Story.given(saved, new DefaultSignatureChosen({ scope: "platform:mastodon", signatureId: other })),
      as(scheduler),
      Story.when(create({ isDefault: true, scope: onMastodon })),
      Story.then(signature, kept(onMastodon)),
      Story.then(name("sign-off"), new NameTaken({ itemId: signatureId })),
      Story.then(
        saved,
        new Shelved({ kind: "signature", itemId: signatureId }),
        new DefaultSignatureChosen({ scope: "platform:mastodon", signatureId, text }),
      ),
      Story.replied({ name: "Sign-off" }),
    ),
  );

  it.effect("a name another signature has, whatever its case, is refused", () =>
    story(
      Story.given(name("sign-off"), new NameTaken({ itemId: other })),
      as(scheduler),
      Story.when(create({ name: "SIGN-OFF" })),
      Story.rejected(new NameInUse({ name: "SIGN-OFF" })),
    ),
  );

  it.effect("a workspace keeps 50 signatures", () =>
    story(
      Story.given(saved, ...Array.from({ length: 50 }, (_, n) => new Shelved({ kind: "signature", itemId: `s-${n}` }))),
      as(scheduler),
      Story.when(create()),
      Story.rejected(new LimitReached({ kind: "signature", maximum: 50 })),
    ),
  );

  it.effect("a member who may not change posts saves no signature", () =>
    story(as(["post:read"]), Story.when(create()), Story.rejected(new MissingPermission({ permission: "post:update" }))),
  );
});

describe("a scope's default", () => {
  it.effect("moved to another scope, a default gives its former scope up and takes the new one", () =>
    story(
      Story.given(signature, kept()),
      Story.given(name("sign-off"), new NameTaken({ itemId: signatureId })),
      Story.given(saved, new DefaultSignatureChosen({ scope: "workspace", signatureId })),
      as(scheduler),
      Story.when(change({ isDefault: true, scope: onSocialAccount })),
      Story.then(signature, new SignatureChanged({ name: "Sign-off", text, scope: onSocialAccount, freedName: null })),
      Story.then(
        saved,
        new DefaultSignatureChosen({ scope: "workspace", signatureId: null }),
        new DefaultSignatureChosen({ scope: "social-account:social-account-mastodon", signatureId, text }),
      ),
    ),
  );

  it.effect("no longer asked to be, a default stops being one", () =>
    story(
      Story.given(signature, kept()),
      Story.given(name("sign-off"), new NameTaken({ itemId: signatureId })),
      Story.given(saved, new DefaultSignatureChosen({ scope: "workspace", signatureId })),
      as(scheduler),
      Story.when(change({ isDefault: false })),
      Story.then(signature, new SignatureChanged({ name: "Sign-off", text, scope: everywhere, freedName: null })),
      Story.then(saved, new DefaultSignatureChosen({ scope: "workspace", signatureId: null })),
    ),
  );
});

describe("changing and removing a signature", () => {
  it.effect("renamed, a signature lets its former name go", () =>
    story(
      Story.given(signature, kept()),
      Story.given(name("sign-off"), new NameTaken({ itemId: signatureId })),
      as(scheduler),
      Story.when(change({ name: "Disclosure" })),
      Story.then(
        signature,
        new SignatureChanged({
          name: "Disclosure",
          text,
          scope: everywhere,
          freedName: nameKeyOf(ws, "signature", "Sign-off"),
        }),
      ),
      Story.then(name("disclosure"), new NameTaken({ itemId: signatureId })),
      Story.then(name("sign-off"), new NameFreed({ itemId: signatureId })),
    ),
  );

  it.effect("another workspace's signature is not found", () =>
    story(
      Story.given(signature, new SignatureCreated({ workspaceId: otherWs, name: "Theirs", text, scope: everywhere })),
      as(scheduler),
      Story.when(change()),
      Story.rejected(new SignatureNotFound({ signatureId })),
    ),
  );

  it.effect("removed, a signature lets its name go, no longer counts, and is no longer a default", () =>
    story(
      Story.given(signature, kept()),
      Story.given(name("sign-off"), new NameTaken({ itemId: signatureId })),
      Story.given(
        saved,
        new Shelved({ kind: "signature", itemId: signatureId }),
        new DefaultSignatureChosen({ scope: "workspace", signatureId }),
      ),
      as(scheduler),
      Story.when(new RemoveSignature({ signatureId })),
      Story.then(signature, new SignatureRemoved({ freedName: nameKeyOf(ws, "signature", "Sign-off") })),
      Story.then(name("sign-off"), new NameFreed({ itemId: signatureId })),
      Story.then(saved, new Unshelved({ kind: "signature", itemId: signatureId })),
      Story.when(new RemoveSignature({ signatureId })),
      Story.rejected(new SignatureNotFound({ signatureId })),
    ),
  );
});
