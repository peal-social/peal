import { assert, describe, it } from "@effect/vitest";
import { readReturnNotice } from "../src/app/ReturnNotice.ts";

const notice = (query: string, onSecurityPage = false) =>
  readReturnNotice(new URLSearchParams(query), onSecurityPage);

describe("coming back from another site", () => {
  it("names the network the way people do", () => {
    assert.strictEqual(notice("connected=linkedin")?.title, "LinkedIn connected");
    assert.strictEqual(notice("connected=x&oauth_error=access_denied")?.title, "X didn't connect");
    assert.isNull(notice(""));
    // LinkedIn has a code of its own for its Cancel link.
    assert.strictEqual(
      notice("connected=linkedin&oauth_error=user_cancelled_login")?.description,
      "Access wasn't allowed, so nothing changed.",
    );
  });

  it("says nothing was connected when Peal couldn't check whether it may be", () => {
    assert.strictEqual(
      notice("connected=x&oauth_error=temporarily_unavailable")?.description,
      "Peal couldn't check this right now. Nothing was connected. Try again in a minute.",
    );
  });

  it("says why a sign-in method wasn't added, and only on the page that adds them", () => {
    const refused = "error=email_doesn%27t_match";
    assert.strictEqual(
      notice(refused, true)?.description,
      "It uses another email address than your Peal account.",
    );
    assert.isNull(notice(refused));
    assert.strictEqual(
      notice("error=access_denied", true)?.description,
      "Access wasn't allowed, so nothing changed.",
    );
    assert.strictEqual(
      notice("error=account_ownership_conflict", true)?.description,
      "Another Peal account already signs in with it.",
    );
  });
});
