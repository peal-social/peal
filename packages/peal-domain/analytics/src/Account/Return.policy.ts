import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MovePost } from "../Post/MovePost.command.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { Snapshots } from "../Snapshots.ts";
import { Account } from "./Account.aggregate.ts";
import { DropAccount } from "./DropAccount.rewrite.ts";
import { AccountHandedOver, HandOverAccount } from "./HandOverAccount.command.ts";
import { AccountTracked } from "./TrackAccount.command.ts";

/**
 * When an account comes back as a new one within the week, the old one
 * hands over to it: each of its posts moves to the new account (and those
 * stopped while it was gone are tracked again while their window is open),
 * its days and counters become the new one's in the store, and the old
 * account goes. The old account decides whether it still can: one
 * forgotten meanwhile records nothing, and the new one starts afresh.
 * Every command takes its id from the accounts, so a redelivery moves
 * nothing twice.
 */
export class Return extends Domain.Policy(
  "Return",
  { from: Account, on: [AccountTracked, AccountHandedOver] },
  { description: "Hands an account that left, and its posts, to the account it came back as." },
) {}

export const ReturnLive = Return.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;
    const posts = yield* Post;
    const snapshots = yield* Snapshots;
    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "AccountTracked") {
        if (event.from === null) return;
        yield* accounts.send(new HandOverAccount({ accountId: event.from, to: source.id }), {
          commandId: `return:${event.from}`,
        });
        return;
      }
      const from = source.id;
      const to = event.to;
      for (const targetId of yield* snapshots.postsOf(from)) {
        yield* posts.send(new MovePost({ targetId, from, accountId: to }), { commandId: `move:${targetId}:${to}` });
      }
      yield* snapshots.moveAccount(from, to);
      yield* accounts.rewrite(source, new DropAccount(), { rewriteId: `drop:${from}` }).pipe(Effect.orDie);
    });
  }),
);
