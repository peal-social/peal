import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { AdsUnavailable } from "../src/AdAccount/ConnectAdAccount.command.ts";
import { Connection } from "../src/AdAccount/Connection.aggregate.ts";
import { RecordSignIn, SignedIn } from "../src/AdAccount/RecordSignIn.command.ts";
import { ReconnectNeeded, RejectToken } from "../src/AdAccount/RejectToken.command.ts";
import { RemoveSignIn, SignInRemoved } from "../src/AdAccount/RemoveSignIn.command.ts";
import { SignInNotFound } from "../src/AdAccount/SignInNotFound.rejection.ts";
import { SignIns } from "../src/AdAccount/SignIns.view.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { TokenRejected } from "../src/Placement/NetworkErrors.ts";
import { Placement } from "../src/Placement/Placement.saga.ts";
import {
  adminPermissions,
  as,
  at,
  boostId,
  connectionId,
  editorPermissions,
  modes,
  now,
  otherWs,
  owner,
  story,
  ws,
} from "./fixtures.ts";
import { askedBoost, boostFailed, held, letGo, one, place } from "./placing.ts";

const connection = Connection.ref(connectionId);
const signIn = RecordSignIn.make({ connectionId, workspaceId: ws, network: "meta", userId: owner });
const signedIn = SignedIn.make({ workspaceId: ws, network: "meta", userId: owner });

describe("a workspace's sign-ins", () => {
  it.effect(
    "the list holds each sign-in, who made it and when, marked once the network refuses it",
    () =>
      story(
        Story.clock(now),
        Story.given(connection, signedIn),
        Story.view(SignIns, ws, {
          signIns: {
            [connectionId]: {
              network: "meta",
              userId: owner,
              access: "working",
              signedInAt: at(now),
            },
          },
        }),
        Story.when(RejectToken.make({ connectionId })),
        Story.then(connection, ReconnectNeeded.make({ workspaceId: ws })),
        Story.view(SignIns, ws, {
          signIns: {
            [connectionId]: {
              network: "meta",
              userId: owner,
              access: "reconnectNeeded",
              signedInAt: at(now),
            },
          },
        }),
        // Another workspace's list holds none of it.
        Story.view(SignIns, otherWs, Story.none),
      ),
  );

  it.effect(
    "a member who manages ads removes a sign-in, working or not: it leaves the list, and is gone",
    () =>
      story(
        Story.clock(now),
        Story.given(connection, signedIn, ReconnectNeeded.make({ workspaceId: ws })),
        as(adminPermissions),
        Story.when(RemoveSignIn.make({ connectionId })),
        Story.then(connection, SignInRemoved.make({ workspaceId: ws })),
        Story.view(SignIns, ws, { signIns: {} }),
        Story.when(RemoveSignIn.make({ connectionId })),
        Story.rejected(SignInNotFound.make({ connectionId })),
      ),
  );

  it.effect("a member who only reads ads, or another workspace's, removes nothing", () =>
    story(
      Story.given(connection, signedIn),
      as(editorPermissions),
      Story.when(RemoveSignIn.make({ connectionId })),
      Story.rejected(MissingPermission.make({ permission: "ads:manage" })),
      as(adminPermissions, undefined, otherWs),
      Story.when(RemoveSignIn.make({ connectionId })),
      Story.rejected(MissingPermission.make({ permission: "ads:manage" })),
      Story.then(connection),
    ),
  );
});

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
    story(
      modes({ meta: "off", google: "off" }),
      Story.when(signIn),
      Story.rejected(AdsUnavailable.make({ network: "meta" })),
    ),
  );

  it.effect("a refused token waits for the person, told once; signing in again makes it work", () =>
    story(
      Story.given(connection, signedIn),
      Story.when(RejectToken.make({ connectionId })),
      Story.then(connection, ReconnectNeeded.make({ workspaceId: ws })),
      Story.when(RejectToken.make({ connectionId })),
      Story.then(connection),
      modes(),
      Story.when(signIn),
      Story.then(connection, signedIn),
    ),
  );

  it.effect(
    "a placement that finds the token refused fails its boost and marks the connection",
    () =>
      story(
        ...askedBoost,
        Story.given(connection, signedIn),
        place,
        ...held,
        Story.call(Network.describe, {}),
        Story.fail(Network.describe, TokenRejected.make()),
        Story.then(one, boostFailed("reconnectNeeded")),
        ...letGo(),
        Story.then(connection, ReconnectNeeded.make({ workspaceId: ws })),
        Story.saga(Placement, boostId(1), { _tag: "Completed", result: undefined }),
      ),
  );
});
