import { describe, expect, it } from "@effect/vitest";
import { Exit, Option } from "effect";
import { UnknownSocialAccounts } from "peal-domain-publishing/Rules/UnknownSocialAccounts.rejection";
import { NameInUse } from "peal-domain-publishing/Saved/Name.aggregate";
import { LimitReached } from "peal-domain-publishing/Saved/Saved.aggregate";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { SignatureNotFound } from "peal-domain-publishing/Signature/SignatureNotFound.rejection";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { TagNotFound } from "peal-domain-publishing/Tag/TagNotFound.rejection";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import { savedItemErrorOf } from "#settings/saved-item-error.ts";

describe(savedItemErrorOf, () => {
  it("has nothing to say of a call that worked", () => {
    expect(savedItemErrorOf(Exit.succeed("done"))).toStrictEqual(Option.none());
  });

  it.each([
    ["a name already taken", new NameInUse({ name: "Launch" }), "nameTaken"],
    [
      "something gone",
      new SignatureNotFound({ signatureId: SignatureId.make("gone") }),
      "notFound",
    ],
    ["a tag gone", new TagNotFound({ tagId: TagId.make("gone") }), "notFound"],
    [
      "channels disconnected",
      new UnknownSocialAccounts({
        socialAccountIds: [SocialAccountId.make("gone")],
      }),
      "unknownChannels",
    ],
    [
      "a role that may not",
      new MissingPermission({ permission: "post:update" }),
      "forbidden",
    ],
  ])("explains %s", (_, refusal, key) => {
    expect(savedItemErrorOf(Exit.fail(refusal))).toStrictEqual(
      Option.some({ key })
    );
  });

  it("says how many the workspace may keep", () => {
    expect(
      savedItemErrorOf(
        Exit.fail(new LimitReached({ kind: "tag", maximum: 100 }))
      )
    ).toStrictEqual(Option.some({ allowed: 100, key: "tooMany" }));
  });

  it("calls anything else unknown: another error, or a defect", () => {
    expect(savedItemErrorOf(Exit.fail({ _tag: "SomethingNew" }))).toStrictEqual(
      Option.some({ key: "unknown" })
    );
    expect(savedItemErrorOf(Exit.die("the server is down"))).toStrictEqual(
      Option.some({ key: "unknown" })
    );
  });
});
