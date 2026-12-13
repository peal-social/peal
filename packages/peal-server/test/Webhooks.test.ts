import { createHmac } from "node:crypto";
import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import { signWebhook, verifyWebhook } from "@peal-social/sdk";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Dns from "effect/net/Dns";
import * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { type Actor, member, staff } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Delivery } from "peal-domain-shared/WebhookEvents";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Announcements as WebhooksAnnouncements } from "peal-domain-webhooks/Announcements";
import { TooManyEndpoints } from "peal-domain-webhooks/Endpoint/CreateEndpoint.command";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import type { SecretId } from "peal-domain-webhooks/Endpoint/Secret";
import type { Told } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { InternalApi } from "peal-domain-webhooks/InternalApi.api";
import { MemberApi } from "peal-domain-webhooks/MemberApi.api";
import { TooManySends } from "peal-domain-webhooks/SendBudget.middleware";
import { StaffApi } from "peal-domain-webhooks/StaffApi.api";
import { jobs } from "../src/Jobs.ts";
import { outboundGuard } from "../src/Outbound/OutboundGuard.ts";
import { PublicHttpOver } from "../src/Outbound/PublicHttp.ts";
import { type Exchange, Transport, TransportFailed } from "../src/Outbound/Transport.ts";
import { tokenCipherOf } from "../src/SocialAccounts/TokenCipher.ts";
import {
  createEndpoint,
  failuresInARow,
  holdingsOf,
  rotateSecret,
  settleAll,
  settledPerRound,
  settleWithin,
  updateEndpoint,
} from "../src/Webhooks/Issue.ts";
import { SecretRows } from "../src/Webhooks/SecretRows.ts";
import { WebhooksMemoryStores } from "../src/Webhooks/Stores.ts";
import { refusalOf } from "../src/Webhooks/WebhookRoutes.ts";
import { hostWebhooks } from "../src/Webhooks/WebhooksLive.ts";
import { WebhookVault, WebhookVaultLive } from "../src/Webhooks/WebhookVault.ts";
import { actingAs } from "./support.ts";

// The webhooks model hosted as the server hosts it, over Domain.InMemory
// with its stores in memory, its secrets sealed on a keyring drawn for the
// run, and its receivers reached through the guarded client, whose
// resolver and transport are fakes: nothing leaves the process. Synthetic
// workspaces, addresses and values only.

/** What the fake receivers were sent, and how they answer. */
class Receiver extends Context.Service<
  Receiver,
  {
    readonly sent: Array<Exchange>;
    answer: (exchange: Exchange) => { readonly status: number; readonly body: string } | "fail";
  }
>()("Test/Webhooks/Receiver") {}

/** The names the resolver answers, which a test may change. */
class Names extends Context.Service<Names, Map<string, ReadonlyArray<string>>>()(
  "Test/Webhooks/Names",
) {}

const receiverLayer = Layer.sync(Receiver, () => ({
  sent: [],
  answer: () => ({ status: 200, body: "" }),
}));
const namesLayer = Layer.sync(
  Names,
  () =>
    new Map<string, ReadonlyArray<string>>([
      ["receiver.example", ["34.120.0.10"]],
      ["other.example", ["34.120.0.20"]],
      ["inside.example", ["10.0.0.5"]],
    ]),
);

const fakes = Layer.mergeAll(
  Layer.effect(
    Transport,
    Effect.map(Receiver, (receiver) =>
      Transport.of({
        exchange: (exchange) =>
          Effect.suspend(() => {
            receiver.sent.push(exchange);
            const answer = receiver.answer(exchange);
            return answer === "fail"
              ? Effect.fail(new TransportFailed())
              : Effect.succeed({
                  status: answer.status,
                  headers: {},
                  body: new TextEncoder().encode(answer.body),
                  overflowed: false,
                });
          }),
      }),
    ),
  ),
  Layer.effect(
    Dns.Dns,
    Effect.map(Names, (names) =>
      Dns.make({
        lookup: (host) => {
          const addresses = names.get(String(host));
          return addresses === undefined
            ? Effect.fail(
                new Dns.DnsError({ reason: "NotFound", method: "lookup", hostname: String(host) }),
              )
            : Effect.succeed(
                addresses.map((address: string) => NetAddress.ipFromStringUnsafe(address)),
              );
        },
      }),
    ),
  ),
).pipe(Layer.provideMerge(Layer.merge(receiverLayer, namesLayer)));

const keyring = () =>
  `run:${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")}`;

/** The model hosted over fresh stores and fakes, with its internal client. */
const world = () => {
  const outbound = PublicHttpOver.pipe(
    Layer.provideMerge(
      outboundGuard({ allowedHosts: new Set(), ownOrigin: new URL("https://app.peal.test") }),
    ),
    Layer.provideMerge(fakes),
  );
  const shared = Layer.mergeAll(
    Domain.InMemory,
    WebhooksMemoryStores,
    tokenCipherOf(keyring()).pipe(Layer.orDie),
  );
  // Every command passes `Audited` as recorded: the audit log is the audit logs' own tests' to prove.
  const recorded = Layer.succeed(Audited, (effect) => effect);
  const host = hostWebhooks(
    recorded,
    shared,
    Layer.mergeAll(
      outbound,
      Layer.succeed(
        WebhooksAnnouncements,
        WebhooksAnnouncements.of({ announce: () => Effect.void }),
      ),
    ),
  );
  return Layer.mergeAll(host, InternalApi.layerClientInProcess.pipe(Layer.provide(host))).pipe(
    Layer.provideMerge(Layer.mergeAll(shared, outbound)),
  );
};

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.scoped, Effect.provide(world()));

// Each Api's client acting as `actor`, over the model the world hosts, as the session would make it.
const membersAs = (actor: Actor) =>
  MemberApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(MemberApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );
const staffAs = (actor: Actor) =>
  StaffApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(StaffApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );
/** What the routes give the issuer: the member client acting as `actor`. */
const asMember = (actor: Actor) => Layer.effect(MemberApi.Client, membersAs(actor));

/** The manager's client, whose UpdateEndpoint commits, then answers that the view on the stream named `prefix…` did not catch up. */
const timingOutOn = (prefix: string) =>
  Layer.effect(
    MemberApi.Client,
    Effect.map(membersAs(manager), (client) => ({
      ...client,
      UpdateEndpoint: (...args: Parameters<typeof client.UpdateEndpoint>) =>
        client.UpdateEndpoint(...args).pipe(
          Effect.flatMap((receipt) => {
            const commit = receipt.commits.find((each) => each.stream.startsWith(prefix));
            return Effect.fail(
              Domain.ConsistencyTimeout.make({
                view: "Endpoints",
                key: ws,
                stream: commit?.stream ?? "",
                version: commit?.version ?? 0,
              }),
            );
          }),
        ),
    })),
  );

const ws = WorkspaceId.make("ws-webhooks-synthetic");
const otherWs = WorkspaceId.make("ws-webhooks-other-synthetic");
const manager = member(ws, ["webhooks:read", "webhooks:manage"]);
const reader = member(ws, ["webhooks:read"]);
const mastodon = SocialAccountId.make("social-account-synthetic");
const t0 = DateTime.makeUnsafe("2026-11-30T09:00:00.000Z");

const tagOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit)
    ? Option.match(Exit.findErrorOption(exit), {
        onNone: () => "defect",
        onSome: (error) => (error as { readonly _tag?: string })._tag ?? "unknown",
      })
    : "success";

/** Reads until `done` holds: views, projections and sagas catch up just after a command. */
const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("10 millis"), until: done, times: 200 }));

const create = (url: string, headers: ReadonlyArray<{ name: string; value: string }> = []) =>
  createEndpoint(
    {
      workspaceId: ws,
      url,
      description: "Synthetic receiver",
      eventTypes: ["post.published"],
      socialAccountIds: [],
      enabled: true,
      headers: headers.map(({ name, value }) => ({ name, value: Redacted.make(value) })),
    },
    Headers.empty,
  ).pipe(Effect.provide(asMember(manager)));

const published = (n: number): Told => ({
  type: "post.published",
  data: {
    postId: PostId.make(`post-${n}`),
    socialAccountId: mastodon,
    platform: "mastodon",
    targetId: PostTargetId.make(`target-${n}`),
    parts: { count: 1, live: 1 },
    round: 1,
    permalink: `https://social.example/@peal/${n}`,
    publishedAt: t0,
  },
});

/** Publishing's webhook policy telling a post published, as the system. */
const publish = (n: number) =>
  Effect.gen(function* () {
    const webhooks = yield* InternalApi.Client;
    const eventId = EventId.make(`Post/post-${n}:1`);
    const told = published(n);
    yield* webhooks.PublishEvent(
      {
        eventId,
        workspaceId: ws,
        occurredAt: t0,
        resourceId: `post-${n}`,
        socialAccountIds: [mastodon],
        payload: told,
      },
      { commandId: `webhook:${eventId}`, consistency: "strong" },
    );

    return eventId;
  });

const headerOf = (exchange: Exchange, name: string) => exchange.headers[name];

/** Whether `signature` holds a valid `v1` signature of the exchange under `secret`. */
const signedWith = (exchange: Exchange, secret: string): boolean => {
  const id = headerOf(exchange, "webhook-id") ?? "";
  const timestamp = headerOf(exchange, "webhook-timestamp") ?? "";
  const body = new TextDecoder().decode(exchange.body ?? new Uint8Array());
  const expected = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64"))
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return (headerOf(exchange, "webhook-signature") ?? "").split(" ").includes(`v1,${expected}`);
};

/** The event the SDK's `verifyWebhook` reads from the exchange under `secret`, as a receiver would. */
const verifiedWith = (exchange: Exchange, secret: string) =>
  Effect.promise(() =>
    verifyWebhook({ secret, headers: exchange.headers, body: exchange.body ?? new Uint8Array() }),
  );

describe("the webhooks model, hosted", () => {
  it.live(
    "an endpoint is created with a secret shown once, and each delivery is signed and sent to the address checked",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          const { endpoint, secret } = yield* create(
            "https://receiver.example/hooks?token=synthetic",
            [{ name: "X-Token", value: "synthetic-header-value" }],
          );
          assert.isNotNull(endpoint);
          assert.match(Redacted.value(secret), /^whsec_[A-Za-z0-9+/]{43}=$/u);
          const members = yield* membersAs(reader);
          const view = yield* eventually(
            members.Endpoints.get(ws),
            (state) => state !== null && Object.keys(state.endpoints).length === 1,
          );
          assert.deepStrictEqual(Object.values(view?.endpoints ?? {})[0]?.headerNames, ["X-Token"]);

          const eventId = yield* publish(1);
          yield* eventually(
            Effect.sync(() => receiver.sent.length),
            (n) => n === 1,
          );
          const [exchange] = receiver.sent;
          if (exchange === undefined) return assert.fail("nothing was sent");
          // Pinned to the address the guard checked, the name kept for the Host and TLS.
          assert.strictEqual(exchange.destination.address, "34.120.0.10");
          assert.strictEqual(
            exchange.destination.url.href,
            "https://receiver.example/hooks?token=synthetic",
          );
          assert.strictEqual(exchange.method, "POST");
          assert.strictEqual(headerOf(exchange, "webhook-id"), eventId);
          assert.strictEqual(headerOf(exchange, "x-token"), "synthetic-header-value");
          assert.strictEqual(headerOf(exchange, "content-type"), "application/json");
          assert.strictEqual(headerOf(exchange, "user-agent"), "Peal-Webhooks");
          assert.isTrue(signedWith(exchange, Redacted.value(secret)));
          // The SDK's test signer gives the very signature the server sent.
          const resigned = yield* Effect.promise(() =>
            signWebhook({
              secret: Redacted.value(secret),
              id: headerOf(exchange, "webhook-id") ?? "",
              timestamp: new Date(Number(headerOf(exchange, "webhook-timestamp")) * 1000),
              body: exchange.body ?? new Uint8Array(),
            }),
          );
          assert.strictEqual(
            resigned["webhook-signature"],
            headerOf(exchange, "webhook-signature"),
          );
          const verified = yield* verifiedWith(exchange, Redacted.value(secret));
          assert.strictEqual(verified.id, eventId);
          assert.strictEqual(verified.type, "post.published");
          assert.strictEqual(verified.data.workspaceId, ws);
          assert.strictEqual(exchange.maxBytes, 1_048_576);

          const log = yield* eventually(
            members.List({}),
            (page) => page.entries[0]?.status === "succeeded",
          );
          assert.strictEqual(log.entries[0]?.eventId, eventId);
          assert.deepStrictEqual(
            log.entries[0]?.attempts.map((attempt) => attempt.outcome),
            [{ _tag: "Answered", status: 200, excerpt: null }],
          );
        }),
      ),
  );

  it.live(
    "an address inside the network, unknown or Peal's own is refused before the model, and what was drawn is forgotten",
    () =>
      run(
        Effect.gen(function* () {
          const rows = yield* SecretRows;
          const insideExit = yield* Effect.exit(create("https://inside.example/hooks"));
          assert.strictEqual(tagOf(insideExit), "UrlNotDeliverable");
          const unknownExit = yield* Effect.exit(create("https://nowhere.example/hooks"));
          assert.strictEqual(tagOf(unknownExit), "UrlNotDeliverable");
          const ownOriginExit = yield* Effect.exit(create("https://app.peal.test/api/hooks"));
          assert.strictEqual(tagOf(ownOriginExit), "UrlNotDeliverable");
          const plainHttpExit = yield* Effect.exit(create("http://receiver.example/hooks"));
          assert.strictEqual(tagOf(plainHttpExit), "InvalidUrl");
          // A reader may not create one: refused by the model, and nothing kept.
          const byReader = yield* Effect.exit(
            createEndpoint(
              {
                workspaceId: ws,
                url: "https://receiver.example/hooks",
                description: "",
                eventTypes: ["post.published"],
                socialAccountIds: [],
                enabled: true,
                headers: [],
              },
              Headers.empty,
            ).pipe(Effect.provide(asMember(reader))),
          );
          assert.strictEqual(tagOf(byReader), "MissingPermission");
          // Every secret drawn for a refused command was abandoned at once: nothing waits to be settled.
          const unsettled = yield* rows.unsettled(new Date(Date.now() + 3_600_000), 100);
          assert.deepStrictEqual(unsettled, []);
          const members = yield* membersAs(reader);
          assert.deepStrictEqual((yield* members.Endpoints.get(ws))?.endpoints ?? {}, {});
        }),
      ),
  );

  it.live(
    "a name that moves inside the network after the check is refused at the next attempt, nothing sent",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          const names = yield* Names;
          yield* create("https://receiver.example/hooks");
          names.set("receiver.example", ["127.0.0.1"]);
          yield* publish(2);
          const members = yield* membersAs(reader);
          const log = yield* eventually(
            members.List({}),
            (page) => (page.entries[0]?.attempts.length ?? 0) > 0,
          );
          assert.deepStrictEqual(log.entries[0]?.attempts[0]?.outcome, {
            _tag: "Unanswered",
            reason: "refused",
          });
          assert.strictEqual(log.entries[0]?.status, "pending");
          assert.strictEqual(receiver.sent.length, 0);
        }),
      ),
  );

  it.live("a refusal keeps an excerpt of the answer; 410 Gone disables the endpoint", () =>
    run(
      Effect.gen(function* () {
        const receiver = yield* Receiver;
        yield* create("https://receiver.example/hooks");
        receiver.answer = () => ({
          status: 500,
          body: `  Synthetic\u0000 failure\n${"x".repeat(2000)}`,
        });
        yield* publish(3);
        const members = yield* membersAs(reader);
        const failing = yield* eventually(
          members.List({}),
          (page) => (page.entries[0]?.attempts.length ?? 0) > 0,
        );
        const outcome = failing.entries[0]?.attempts[0]?.outcome;
        assert.strictEqual(outcome?._tag, "Answered");
        if (outcome?._tag === "Answered") {
          assert.strictEqual(outcome.status, 500);
          assert.isTrue(outcome.excerpt?.startsWith("Synthetic failure xxx"));
          assert.strictEqual(Array.from(outcome.excerpt ?? "").length, 256);
        }

        receiver.answer = () => ({ status: 410, body: "" });
        yield* publish(4);
        const view = yield* eventually(
          members.Endpoints.get(ws),
          (state) => Object.values(state?.endpoints ?? {})[0]?.status._tag === "Disabled",
        );
        const status = Object.values(view?.endpoints ?? {})[0]?.status;
        assert.deepStrictEqual(status?._tag === "Disabled" ? status.reason : null, "gone");
      }),
    ),
  );

  it.live("a rotated secret signs beside the new one, and both are verified", () =>
    run(
      Effect.gen(function* () {
        const receiver = yield* Receiver;
        const created = yield* create("https://receiver.example/hooks");
        const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
        const rotated = yield* rotateSecret({ workspaceId: ws, endpointId }, Headers.empty).pipe(
          Effect.provide(asMember(manager)),
        );
        assert.notStrictEqual(Redacted.value(rotated.secret), Redacted.value(created.secret));
        const eventId = yield* publish(5);
        yield* eventually(
          Effect.sync(() => receiver.sent.length),
          (n) => n === 1,
        );
        const [exchange] = receiver.sent;
        if (exchange === undefined) return assert.fail("nothing was sent");
        assert.strictEqual((headerOf(exchange, "webhook-signature") ?? "").split(" ").length, 2);
        assert.isTrue(signedWith(exchange, Redacted.value(rotated.secret)));
        assert.isTrue(signedWith(exchange, Redacted.value(created.secret)));
        // The SDK's verifier accepts the delivery under either secret.
        const verified = yield* Effect.all(
          [
            verifiedWith(exchange, Redacted.value(rotated.secret)),
            verifiedWith(exchange, Redacted.value(created.secret)),
          ],
          { concurrency: 1 },
        );
        assert.deepStrictEqual(
          verified.map(({ id }) => id),
          [eventId, eventId],
        );
        // A reader cannot rotate it, and nothing it drew is kept.
        const refused = yield* Effect.exit(
          rotateSecret({ workspaceId: ws, endpointId }, Headers.empty).pipe(
            Effect.provide(asMember(reader)),
          ),
        );
        assert.strictEqual(tagOf(refused), "MissingPermission");
        const rows = yield* SecretRows;
        assert.strictEqual((yield* rows.secretsOf(endpointId)).length, 2);
      }),
    ),
  );

  it.live(
    "a create that committed but timed out keeps its secret, so a rotation after it still signs",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          // The member client, whose CreateEndpoint commits, then answers that its views did not catch up.
          const timingOut = Layer.effect(
            MemberApi.Client,
            Effect.map(membersAs(manager), (client) => ({
              ...client,
              CreateEndpoint: (...args: Parameters<typeof client.CreateEndpoint>) =>
                client.CreateEndpoint(...args).pipe(
                  Effect.flatMap((receipt) => {
                    const commit =
                      receipt.commits.find((each) => each.stream.startsWith("Endpoint/")) ??
                      receipt.commits[0];
                    return Effect.fail(
                      Domain.ConsistencyTimeout.make({
                        view: "Endpoints",
                        key: ws,
                        stream: commit?.stream ?? "",
                        version: commit?.version ?? 0,
                      }),
                    );
                  }),
                ),
            })),
          );
          const endpointId = EndpointId.make("ep-timed-out-synthetic");
          const failed = yield* Effect.exit(
            createEndpoint(
              {
                endpointId,
                workspaceId: ws,
                url: "https://receiver.example/hooks",
                description: "Synthetic receiver",
                eventTypes: ["post.published"],
                socialAccountIds: [],
                enabled: true,
                headers: [],
              },
              Headers.empty,
            ).pipe(Effect.provide(timingOut)),
          );
          assert.strictEqual(tagOf(failed), "ConsistencyTimeout");
          const rows = yield* SecretRows;
          const kept = yield* rows.secretsOf(endpointId);
          assert.deepStrictEqual(
            kept.map((row) => row.recorded),
            [true],
          );
          const rotated = yield* rotateSecret({ workspaceId: ws, endpointId }, Headers.empty).pipe(
            Effect.provide(asMember(manager)),
          );
          yield* publish(10);
          yield* eventually(
            Effect.sync(() => receiver.sent.length),
            (n) => n === 1,
          );
          const [exchange] = receiver.sent;
          if (exchange === undefined) return assert.fail("nothing was sent");
          assert.strictEqual((headerOf(exchange, "webhook-signature") ?? "").split(" ").length, 2);
          assert.isTrue(signedWith(exchange, Redacted.value(rotated.secret)));
        }),
      ),
  );

  it.live(
    "a retiring secret the vault lost is left out of the signature; the current one still signs",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          const created = yield* create("https://receiver.example/hooks");
          const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
          // The first secret goes missing from the vault.
          const rows = yield* SecretRows;
          yield* rows.record(endpointId, { secretIds: [] }, 1_000_000);
          const clearedSecrets = yield* rows.secretsOf(endpointId);
          assert.deepStrictEqual(clearedSecrets, []);
          const rotated = yield* rotateSecret({ workspaceId: ws, endpointId }, Headers.empty).pipe(
            Effect.provide(asMember(manager)),
          );
          yield* publish(11);
          yield* eventually(
            Effect.sync(() => receiver.sent.length),
            (n) => n === 1,
          );
          const [exchange] = receiver.sent;
          if (exchange === undefined) return assert.fail("nothing was sent");
          assert.strictEqual((headerOf(exchange, "webhook-signature") ?? "").split(" ").length, 1);
          assert.isTrue(signedWith(exchange, Redacted.value(rotated.secret)));
        }),
      ),
  );

  it.live("two rotations at once keep every secret the endpoint signs with", () =>
    run(
      Effect.gen(function* () {
        const receiver = yield* Receiver;
        const created = yield* create("https://receiver.example/hooks");
        const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
        const rotate = rotateSecret({ workspaceId: ws, endpointId }, Headers.empty).pipe(
          Effect.provide(asMember(manager)),
        );
        const [first, second] = yield* Effect.all([rotate, rotate], { concurrency: "unbounded" });
        yield* publish(12);
        yield* eventually(
          Effect.sync(() => receiver.sent.length),
          (n) => n === 1,
        );
        const [exchange] = receiver.sent;
        if (exchange === undefined) return assert.fail("nothing was sent");
        assert.strictEqual((headerOf(exchange, "webhook-signature") ?? "").split(" ").length, 3);
        for (const secret of [created.secret, first.secret, second.secret])
          assert.isTrue(signedWith(exchange, Redacted.value(secret)));
        const rows = yield* SecretRows;
        assert.deepStrictEqual(
          (yield* rows.secretsOf(endpointId)).map((row) => row.recorded),
          [true, true, true],
        );
      }),
    ),
  );

  it.live(
    "a header change whose views timed out on the roster is the set a kept value is copied from",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          const rows = yield* SecretRows;
          const created = yield* create("https://receiver.example/hooks", [
            { name: "X-Token", value: "synthetic-first" },
          ]);
          const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
          const firstSet = (yield* holdingsOf(endpointId)).holdings.setId ?? "";
          const failed = yield* Effect.exit(
            updateEndpoint(
              {
                workspaceId: ws,
                endpointId,
                headers: [{ name: "X-Token", value: Redacted.make("synthetic-second") }],
              },
              Headers.empty,
            ).pipe(Effect.provide(timingOutOn("Roster/"))),
          );
          assert.strictEqual(tagOf(failed), "ConsistencyTimeout");
          // The model holds the new set: settled with it at once, the set it replaced deleted.
          const secondSet = (yield* holdingsOf(endpointId)).holdings.setId ?? "";
          assert.notStrictEqual(secondSet, firstSet);
          const replacedHeaders = yield* rows.headers(firstSet);
          assert.deepStrictEqual(replacedHeaders, []);
          assert.deepStrictEqual(
            (yield* rows.headers(secondSet)).map((row) => row.recorded),
            [true],
          );
          // Kept without its value, the header copies the value the endpoint holds, never the one it replaced.
          yield* updateEndpoint(
            { workspaceId: ws, endpointId, headers: [{ name: "X-Token", value: null }] },
            Headers.empty,
          ).pipe(Effect.provide(asMember(manager)));
          yield* publish(14);
          yield* eventually(
            Effect.sync(() => receiver.sent.length),
            (n) => n === 1,
          );
          assert.strictEqual(headerOf(receiver.sent[0] as Exchange, "x-token"), "synthetic-second");
        }),
      ),
  );

  it.live(
    "after an address change of unknown outcome, headers are sealed for the address the endpoint has",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          const created = yield* create("https://receiver.example/hooks");
          const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
          const moved = yield* Effect.exit(
            updateEndpoint(
              { workspaceId: ws, endpointId, url: "https://other.example/hooks" },
              Headers.empty,
            ).pipe(Effect.provide(timingOutOn("Roster/"))),
          );
          assert.strictEqual(tagOf(moved), "ConsistencyTimeout");
          yield* updateEndpoint(
            {
              workspaceId: ws,
              endpointId,
              headers: [{ name: "X-Token", value: Redacted.make("synthetic-moved") }],
            },
            Headers.empty,
          ).pipe(Effect.provide(asMember(manager)));
          yield* publish(15);
          yield* eventually(
            Effect.sync(() => receiver.sent.length),
            (n) => n === 1,
          );
          assert.strictEqual(receiver.sent[0]?.destination.address, "34.120.0.20");
          assert.strictEqual(headerOf(receiver.sent[0] as Exchange, "x-token"), "synthetic-moved");
        }),
      ),
  );

  it.live("a kept header whose value the vault no longer has is refused, never left out", () =>
    run(
      Effect.gen(function* () {
        const created = yield* create("https://receiver.example/hooks", [
          { name: "X-Token", value: "synthetic-header-value" },
        ]);
        const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
        // The set's values go missing from the vault.
        const rows = yield* SecretRows;
        yield* rows.record(endpointId, { setId: null }, 1_000_000);
        const kept = yield* Effect.exit(
          updateEndpoint(
            {
              workspaceId: ws,
              endpointId,
              headers: [
                { name: "X-Token", value: null },
                { name: "X-Team", value: Redacted.make("synthetic-team") },
              ],
            },
            Headers.empty,
          ).pipe(Effect.provide(asMember(manager))),
        );
        assert.strictEqual(tagOf(kept), "HeaderValuesRequired");
        // What it sealed was abandoned with the refusal.
        const unsettled = yield* rows.unsettled(new Date(Date.now() + 3_600_000), 100);
        assert.deepStrictEqual(unsettled, []);
      }),
    ),
  );

  it.live(
    "what was drawn and never recorded is settled with the model at the next draw: kept when held, dropped when not",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          const rows = yield* SecretRows;
          const vault = yield* WebhookVault;
          const created = yield* create("https://receiver.example/hooks");
          const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
          const aged = (secretId: SecretId) =>
            Effect.gen(function* () {
              const rowOption = yield* rows.secret(secretId);
              const row = Option.getOrUndefined(rowOption);
              if (row === undefined) return yield* Effect.die("not drawn");
              yield* rows.putSecret({ ...row, createdAt: new Date(Date.now() - 20 * 60_000) });
            });
          // A rotation whose command went through, the process stopping before it recorded the secret.
          const lost = yield* vault.issueSecret(endpointId);
          yield* aged(lost.secretId);
          const members = yield* membersAs(manager);
          yield* members.RotateSecret(
            { workspaceId: ws, endpointId, secretId: lost.secretId },
            { consistency: "strong" },
          );
          // A secret drawn for a command that never reached the model.
          const stray = yield* vault.issueSecret(endpointId);
          yield* aged(stray.secretId);
          // A create aborted before the model heard of it.
          const never = EndpointId.make("ep-never-created-synthetic");
          const orphan = yield* vault.issueSecret(never);
          yield* aged(orphan.secretId);
          assert.strictEqual((yield* rows.secretsOf(endpointId)).length, 3);

          // The next draw settles them first, here someone of another workspace's, which draws nothing under this endpoint.
          const stranger = member(otherWs, ["webhooks:read", "webhooks:manage"]);
          const foreign = yield* Effect.exit(
            rotateSecret({ workspaceId: otherWs, endpointId }, Headers.empty).pipe(
              Effect.provide(asMember(stranger)),
            ),
          );
          assert.strictEqual(tagOf(foreign), "EndpointNotFound");
          const foreignHeaders = yield* Effect.exit(
            updateEndpoint(
              {
                workspaceId: otherWs,
                endpointId,
                headers: [{ name: "X-Token", value: Redacted.make("synthetic-foreign") }],
              },
              Headers.empty,
            ).pipe(Effect.provide(asMember(stranger))),
          );
          assert.strictEqual(tagOf(foreignHeaders), "EndpointNotFound");
          const unsettled = yield* rows.unsettled(new Date(Date.now() + 3_600_000), 100);
          assert.deepStrictEqual(unsettled, []);
          const secrets = yield* rows.secretsOf(endpointId);
          // The first secret and the lost one, both recorded; the stray one dropped.
          assert.strictEqual(secrets.length, 2);
          assert.isTrue(secrets.every((row) => row.recorded && row.version !== null));
          assert.isTrue(secrets.some((row) => row.secretId === lost.secretId));
          const straySecret = yield* rows.secret(stray.secretId);
          assert.isTrue(Option.isNone(straySecret));
          const orphanSecret = yield* rows.secret(orphan.secretId);
          assert.isTrue(Option.isNone(orphanSecret));
          yield* publish(16);
          yield* eventually(
            Effect.sync(() => receiver.sent.length),
            (n) => n >= 1,
          );
          const exchange = receiver.sent.find((each) => each.destination.url.pathname === "/hooks");
          if (exchange === undefined) return assert.fail("nothing was sent to the first endpoint");
          assert.isTrue(signedWith(exchange, Redacted.value(lost.secret)));
          assert.isTrue(signedWith(exchange, Redacted.value(created.secret)));
        }),
      ),
  );
  it.live(
    "the daily job settles every endpoint left pending, past a round's size, when nothing is drawn",
    () =>
      run(
        Effect.gen(function* () {
          const rows = yield* SecretRows;
          const vault = yield* WebhookVault;
          const created = yield* create("https://receiver.example/hooks");
          const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
          const aged = (secretId: SecretId) =>
            Effect.gen(function* () {
              const rowOption = yield* rows.secret(secretId);
              const row = Option.getOrUndefined(rowOption);
              if (row === undefined) return yield* Effect.die("not drawn");
              yield* rows.putSecret({ ...row, createdAt: new Date(Date.now() - 20 * 60_000) });
            });
          // A rotation that went through, its secret never recorded.
          const lost = yield* vault.issueSecret(endpointId);
          yield* aged(lost.secretId);
          const members = yield* membersAs(manager);
          yield* members.RotateSecret(
            { workspaceId: ws, endpointId, secretId: lost.secretId },
            { consistency: "strong" },
          );
          // More creates aborted before the model heard of them than one round settles.
          const orphans = yield* Effect.forEach(
            Array.from({ length: settledPerRound + 5 }, (_, n) => n),
            (n) =>
              Effect.gen(function* () {
                const drawn = yield* vault.issueSecret(
                  EndpointId.make(`ep-never-created-synthetic-${n}`),
                );
                yield* aged(drawn.secretId);

                return drawn.secretId;
              }),
            { concurrency: 1 },
          );

          const now = yield* DateTime.now;
          const outcome = yield* jobs.webhooksSettle.run(now);
          assert.deepStrictEqual(outcome, {
            settled: settledPerRound + 6,
            failed: 0,
            stopped: false,
          });
          const unsettled = yield* rows.unsettled(new Date(Date.now() + 3_600_000), 1_000);
          assert.deepStrictEqual(unsettled, []);
          const secrets = yield* rows.secretsOf(endpointId);
          assert.strictEqual(secrets.length, 2);
          assert.isTrue(secrets.every((row) => row.recorded && row.version !== null));
          for (const secretId of orphans) {
            const orphanSecret = yield* rows.secret(secretId);
            assert.isTrue(Option.isNone(orphanSecret));
          }
        }),
      ),
  );
  it.live(
    "headers: a value Peal could not send is refused, a kept header must be the endpoint's, manage alone changes them",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          const injected = yield* Effect.exit(
            create("https://receiver.example/hooks", [
              { name: "X-Token", value: "line\r\nInjected: yes" },
            ]),
          );
          assert.strictEqual(tagOf(injected), "HeadersRefused");
          const padded = yield* Effect.exit(
            create("https://receiver.example/hooks", [{ name: "X-Token", value: " synthetic" }]),
          );
          assert.strictEqual(tagOf(padded), "HeadersRefused");

          const created = yield* create("https://receiver.example/hooks", [
            { name: "X-Token", value: "synthetic-header-value" },
          ]);
          const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
          const firstSet = (yield* holdingsOf(endpointId)).holdings.setId;
          const managerOnly = member(ws, ["webhooks:manage"]);
          const update = (
            actor: Actor,
            headers: ReadonlyArray<{ readonly name: string; readonly value: string | null }>,
          ) =>
            updateEndpoint(
              {
                workspaceId: ws,
                endpointId,
                headers: headers.map(({ name, value }) => ({
                  name,
                  value: value === null ? null : Redacted.make(value),
                })),
              },
              Headers.empty,
            ).pipe(Effect.provide(asMember(actor)));
          // A header kept without a value that the endpoint does not have: the model refuses it, as headers it cannot carry.
          const missingHeaderExit = yield* Effect.exit(
            update(manager, [{ name: "X-Other", value: null }]),
          );
          assert.strictEqual(tagOf(missingHeaderExit), "HeadersRefused");
          // A member who may manage webhooks but not read them adds a header, keeping the other.
          yield* update(managerOnly, [
            { name: "X-Token", value: null },
            { name: "X-Team", value: "synthetic-team" },
          ]);
          yield* publish(13);
          yield* eventually(
            Effect.sync(() => receiver.sent.length),
            (n) => n === 1,
          );
          assert.strictEqual(
            headerOf(receiver.sent[0] as Exchange, "x-token"),
            "synthetic-header-value",
          );
          assert.strictEqual(headerOf(receiver.sent[0] as Exchange, "x-team"), "synthetic-team");
          // A reader changes nothing, and nothing it drew is kept.
          const rows = yield* SecretRows;
          const before = (yield* holdingsOf(endpointId)).holdings.setId;
          const readerUpdateExit = yield* Effect.exit(
            update(reader, [{ name: "X-Token", value: "synthetic-x" }]),
          );
          assert.strictEqual(tagOf(readerUpdateExit), "MissingPermission");
          assert.strictEqual((yield* holdingsOf(endpointId)).holdings.setId, before);
          const unsettled = yield* rows.unsettled(new Date(Date.now() + 3_600_000), 100);
          assert.deepStrictEqual(unsettled, []);
          // The set the change replaced went at once; the one the endpoint holds stays.
          const replacedHeaders = yield* rows.headers(firstSet ?? "");
          assert.deepStrictEqual(replacedHeaders, []);
          assert.strictEqual((yield* rows.headers(before ?? "")).length, 2);
        }),
      ),
  );

  it.live("a header value goes only to the origin it was sealed for", () =>
    run(
      Effect.gen(function* () {
        const receiver = yield* Receiver;
        const created = yield* create("https://receiver.example/hooks", [
          { name: "X-Token", value: "synthetic-header-value" },
        ]);
        const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
        const update = (
          request: Omit<Parameters<typeof updateEndpoint>[0], "workspaceId" | "endpointId">,
        ) =>
          updateEndpoint({ workspaceId: ws, endpointId, ...request }, Headers.empty).pipe(
            Effect.provide(asMember(manager)),
          );
        // Another origin, the value not given again: refused.
        const moved = yield* Effect.exit(
          update({
            url: "https://other.example/hooks",
            headers: [{ name: "X-Token", value: null }],
          }),
        );
        assert.strictEqual(tagOf(moved), "HeaderValuesRequired");
        // The same origin, another path: the value is copied.
        yield* update({
          url: "https://receiver.example/v2",
          headers: [{ name: "X-Token", value: null }],
        });
        yield* publish(6);
        yield* eventually(
          Effect.sync(() => receiver.sent.length),
          (n) => n === 1,
        );
        assert.strictEqual(
          headerOf(receiver.sent[0] as Exchange, "x-token"),
          "synthetic-header-value",
        );
        assert.strictEqual(receiver.sent[0]?.destination.url.pathname, "/v2");
        // Another origin with the value given again.
        yield* update({
          url: "https://other.example/hooks",
          headers: [{ name: "X-Token", value: Redacted.make("synthetic-other") }],
        });
        yield* publish(7);
        yield* eventually(
          Effect.sync(() => receiver.sent.length),
          (n) => n === 2,
        );
        assert.strictEqual(headerOf(receiver.sent[1] as Exchange, "x-token"), "synthetic-other");
        assert.strictEqual(receiver.sent[1]?.destination.address, "34.120.0.20");
        // Deleted: its secrets and header values go with it.
        const lastSet = (yield* holdingsOf(endpointId)).holdings.setId ?? "";
        const members = yield* membersAs(manager);
        yield* members.DeleteEndpoint({ workspaceId: ws, endpointId }, { consistency: "strong" });
        const rows = yield* SecretRows;
        yield* eventually(rows.secretsOf(endpointId), (secrets) => secrets.length === 0);
        const remainingHeaders = yield* rows.headers(lastSet);
        assert.deepStrictEqual(remainingHeaders, []);
      }),
    ),
  );

  it.live("tests and single resends count 30 an hour, a refused one given back", () =>
    run(
      Effect.gen(function* () {
        const created = yield* create("https://receiver.example/hooks");
        const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
        const members = yield* membersAs(manager);
        const test = (n: number, id = endpointId) =>
          Effect.exit(
            members.SendTest({
              workspaceId: ws,
              endpointId: id,
              eventId: EventId.make(`test-${n}`),
            }),
          );
        const missingExit = yield* test(0, EndpointId.make("ep-missing"));
        assert.strictEqual(tagOf(missingExit), "EndpointNotFound");
        for (let n = 1; n <= 30; n++) {
          const sentExit = yield* test(n);
          assert.strictEqual(tagOf(sentExit), "success");
        }
        const overLimitExit = yield* test(31);
        assert.strictEqual(tagOf(overLimitExit), "TooManySends");
      }),
    ),
  );

  it.live(
    "a test, with a type or without, and a told event are sent as the documented body of their type",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          const created = yield* create("https://receiver.example/hooks");
          const endpointId = EndpointId.make(created.endpoint?.endpointId ?? "");
          const members = yield* membersAs(manager);
          yield* members.SendTest({
            workspaceId: ws,
            endpointId,
            eventId: EventId.make("test-plain"),
          });
          yield* members.SendTest({
            workspaceId: ws,
            endpointId,
            eventId: EventId.make("test-typed"),
            type: "post.finished",
          });
          yield* publish(3);
          yield* eventually(
            Effect.sync(() => receiver.sent.length),
            (n) => n === 3,
          );
          const read = Schema.decodeUnknownSync(Schema.toCodecJson(Delivery));
          const sent = receiver.sent.map((exchange) =>
            read(JSON.parse(new TextDecoder().decode(exchange.body ?? new Uint8Array())), {
              onExcessProperty: "error",
            }),
          );
          assert.deepStrictEqual(
            sent
              .map((body) => `${body.type}:${body.sample === true}`)
              .sort((a, b) => a.localeCompare(b)),
            ["post.finished:true", "post.published:false", "webhook.test:false"],
          );
          for (const body of sent) assert.strictEqual(body.data.workspaceId, ws);
        }),
      ),
  );

  it.live("staff read endpoints by host and deliveries without answers; members do not", () =>
    run(
      Effect.gen(function* () {
        const receiver = yield* Receiver;
        receiver.answer = () => ({ status: 500, body: "Synthetic words of the receiver" });
        yield* create("https://receiver.example/hooks?token=synthetic");
        yield* publish(8);
        const desk = yield* staffAs(staff("staff-synthetic"));
        const oversight = yield* eventually(
          desk.Oversight.get(ws),
          (state) => Object.keys(state?.endpoints ?? {}).length === 1,
        );
        const seen = Object.values(oversight?.endpoints ?? {})[0];
        assert.strictEqual(seen?.host, "receiver.example");
        assert.notInclude(JSON.stringify(oversight), "token=synthetic");
        const deliveries = yield* eventually(
          desk.Deliveries({ workspaceId: ws }),
          (page) => (page.entries[0]?.attempts.length ?? 0) > 0,
        );
        assert.deepStrictEqual(deliveries.entries[0]?.attempts[0]?.outcome, {
          _tag: "Answered",
          status: 500,
          excerpt: null,
        });
        const asMemberOfStaff = yield* staffAs(manager);
        const oversightExit = yield* Effect.exit(asMemberOfStaff.Oversight.get(ws));
        assert.strictEqual(tagOf(oversightExit), "StaffOnly");
        const deliveriesExit = yield* Effect.exit(asMemberOfStaff.Deliveries({ workspaceId: ws }));
        assert.strictEqual(tagOf(deliveriesExit), "StaffOnly");
      }),
    ),
  );

  it.live(
    "the routes answer each rejection with its declared status, its own fields and its description",
    () =>
      run(
        Effect.gen(function* () {
          const answerOf = (exit: Exit.Exit<unknown, unknown>) =>
            Exit.isFailure(exit)
              ? Option.flatMap(Exit.findErrorOption(exit), refusalOf)
              : Option.none();
          const invalidExit = yield* Effect.exit(create("http://receiver.example/hooks"));
          const invalid = answerOf(invalidExit);
          assert.strictEqual(Option.getOrUndefined(invalid)?.status, 422);
          assert.deepInclude(Option.getOrUndefined(invalid)?.body, {
            _tag: "InvalidUrl",
            problem: "notHttps",
          });
          const insideExit = yield* Effect.exit(create("https://inside.example/hooks"));
          const inside = answerOf(insideExit);
          assert.strictEqual(Option.getOrUndefined(inside)?.status, 422);
          assert.deepInclude(Option.getOrUndefined(inside)?.body, {
            _tag: "UrlNotDeliverable",
            reason: "notPublic",
          });
          const sends = TooManySends.make({ retryAfterSeconds: 30 }).pipe(
            refusalOf,
            Option.getOrUndefined,
          );
          assert.strictEqual(sends?.status, 429);
          assert.deepInclude(sends?.body, { _tag: "TooManySends", retryAfterSeconds: 30 });
          const endpoints = TooManyEndpoints.make({ allowed: 20 }).pipe(
            refusalOf,
            Option.getOrUndefined,
          );
          assert.strictEqual(endpoints?.status, 409);
          assert.isString(endpoints?.body["message"]);
          // What is no rejection of the model is none: the session's go through the API's own errors.
          assert.isTrue(Option.isNone(refusalOf({ _tag: "Unauthorized" })));
          assert.isTrue(Option.isNone(refusalOf(new Error("synthetic"))));
          assert.isTrue(Option.isNone(refusalOf({ _tag: "RpcClientError" })));
        }),
      ),
  );

  it.live(
    "an endpoint's standing says since when it fails and until when its previous secret signs; only its workspace reads it",
    () =>
      run(
        Effect.gen(function* () {
          const receiver = yield* Receiver;
          receiver.answer = () => ({ status: 500, body: "" });
          const { endpoint } = yield* create("https://receiver.example/hooks?token=synthetic");
          const endpointId = endpoint?.endpointId ?? EndpointId.make("ep-missing");
          const members = yield* membersAs(reader);
          const fresh = yield* members.Standing.get(endpointId);
          assert.strictEqual(fresh?.failingSince ?? null, null);
          assert.strictEqual(fresh?.previousSecretExpiresAt ?? null, null);
          yield* publish(9);
          const failing = yield* eventually(
            members.Standing.get(endpointId),
            (state) => (state?.failingSince ?? null) !== null,
          );
          assert.isNotNull(failing?.failingSince ?? null);
          yield* rotateSecret({ workspaceId: ws, endpointId }, Headers.empty).pipe(
            Effect.provide(asMember(manager)),
          );
          const rotated = yield* eventually(
            members.Standing.get(endpointId),
            (state) => (state?.previousSecretExpiresAt ?? null) !== null,
          );
          assert.isNotNull(rotated?.previousSecretExpiresAt ?? null);
          const stranger = yield* membersAs(
            member(WorkspaceId.make("ws-other-synthetic"), ["webhooks:read"]),
          );
          const standingExit = yield* Effect.exit(stranger.Standing.get(endpointId));
          assert.strictEqual(tagOf(standingExit), "MissingPermission");
        }),
      ),
  );
});

// The vault alone, over a model that never answers: the cluster is down.
const unanswered = Layer.mergeAll(
  WebhookVaultLive.pipe(
    Layer.provideMerge(
      Layer.mergeAll(WebhooksMemoryStores, tokenCipherOf(keyring()).pipe(Layer.orDie)),
    ),
  ),
  Layer.mock(InternalApi.Client)({ ReadHoldings: () => Effect.never }),
);

describe("the daily settling, when the model does not answer", () => {
  it.effect(
    "gives each endpoint a few seconds, and stops after a few in a row, leaving every row pending",
    () =>
      Effect.gen(function* () {
        const rows = yield* SecretRows;
        const vault = yield* WebhookVault;
        yield* Effect.forEach(
          Array.from({ length: failuresInARow + 2 }, (_, n) => n),
          (n) =>
            Effect.gen(function* () {
              const drawn = yield* vault.issueSecret(
                EndpointId.make(`ep-unanswered-synthetic-${n}`),
              );
              const rowOption = yield* rows.secret(drawn.secretId);
              const row = Option.getOrUndefined(rowOption);
              if (row === undefined) return yield* Effect.die("not drawn");
              yield* rows.putSecret({
                ...row,
                createdAt: new Date((yield* Clock.currentTimeMillis) - 20 * 60_000),
              });
            }),
          { concurrency: 1 },
        );
        const run = yield* Effect.forkChild(settleAll);
        for (let n = 0; n < failuresInARow; n += 1) {
          yield* TestClock.adjust(settleWithin);
        }
        const outcome = yield* Fiber.join(run);
        assert.deepStrictEqual(outcome, { settled: 0, failed: failuresInARow, stopped: true });
        assert.strictEqual(
          (yield* rows.unsettled(new Date(Date.now() + 3_600_000), 100)).length,
          failuresInARow + 2,
        );
      }).pipe(Effect.provide(unanswered)),
  );
});
