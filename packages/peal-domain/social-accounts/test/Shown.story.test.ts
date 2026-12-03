import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { ProfileReceived } from "../src/Account/ProfileReceived.event.ts";
import { AccountRenamed } from "../src/Account/RenameAccount.command.ts";
import { Shown, shownName } from "../src/Account/Shown.view.ts";
import { account1, profile, story } from "./fixtures.ts";

// Synthetic handles and names only.

describe("how an account shows in another model's screen", () => {
  it.effect("its display name, then the workspace's name for it once given", () =>
    story(
      Story.given(account1, ProfileReceived.make(profile)),
      Story.view(Shown, account1, (v) => shownName(v) === "Peal Example"),
      Story.given(account1, AccountRenamed.make({ label: "Main" })),
      Story.view(Shown, account1, (v) => shownName(v) === "Main"),
      Story.given(
        account1,
        AccountRenamed.make({ label: null }),
        ProfileReceived.make({ ...profile, displayName: null }),
      ),
      Story.view(Shown, account1, (v) => shownName(v) === "@peal_example"),
    ),
  );
});
