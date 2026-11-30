import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { Connection } from "../src/AdAccount/Connection.aggregate.ts";
import { AdsUnavailable } from "../src/AdAccount/ConnectAdAccount.command.ts";
import { RecordSignIn, SignedIn } from "../src/AdAccount/RecordSignIn.command.ts";
import { ReconnectNeeded, RejectToken } from "../src/AdAccount/RejectToken.command.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { TokenRejected } from "../src/Placement/NetworkErrors.ts";
import { Placement } from "../src/Placement/Placement.saga.ts";
import { boostId, connectionId, modes, owner, story, ws } from "./fixtures.ts";
import { askedBoost, boostFailed, held, letGo, one, place } from "./placing.ts";

const connection = Connection.ref(connectionId);
const signIn = new RecordSignIn({ connectionId, workspaceId: ws, network: "meta", userId: owner });
const signedIn = new SignedIn({ workspaceId: ws, network: "meta", userId: owner });

describe("a person's connection to a network", () => {
  it.effect("a sign-in makes it work; signing in again while it works records nothing", () =>
    story(
      modes(),
      Story.when(signIn),
      Story.then(connection, signedIn),
      Story.when(signIn),
      Story.then(connection),
    ),
  );

  it.effect("a network the operator left off takes no sign-in", () =>
    story(modes({ meta: "off", google: "off" }), Story.when(signIn), Story.rejected(new AdsUnavailable({ network: "meta" }))),
  );

  it.effect("a refused token waits for the person, told once; signing in again makes it work", () =>
    story(
      Story.given(connection, signedIn),
      Story.when(new RejectToken({ connectionId })),
      Story.then(connection, new ReconnectNeeded()),
      Story.when(new RejectToken({ connectionId })),
      Story.then(connection),
      modes(),
      Story.when(signIn),
      Story.then(connection, signedIn),
    ),
  );

  it.effect("a placement that finds the token refused fails its boost and marks the connection", () =>
    story(
      ...askedBoost,
      Story.given(connection, signedIn),
      place,
      ...held,
      Story.call(Network.describe, {}),
      Story.fail(Network.describe, new TokenRejected()),
      Story.then(one, boostFailed("reconnectNeeded")),
      ...letGo(),
      Story.then(connection, new ReconnectNeeded()),
      Story.saga(Placement, boostId(1), { _tag: "Completed", result: undefined }),
    ),
  );
});
