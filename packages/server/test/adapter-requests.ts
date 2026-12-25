import type { TargetOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import type { PublishPostInput } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";

/** One request Peal sent while publishing. `fields` is its JSON or form body. */
interface SentRequest {
  readonly fields: Readonly<Record<string, Schema.Json>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly method: string;
  readonly text: string;
  readonly url: URL;
}

type Reply = Parameters<typeof PublicHttpFake>[0] extends (request: infer _) => infer A ? A : never;

const decodeFields = Schema.decodeOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

const fieldsOf = (text: string): SentRequest["fields"] =>
  Option.getOrElse(decodeFields(text), () => Object.fromEntries(new URLSearchParams(text)));

export const jsonReply = (body: Schema.Json, status = 200) => ({
  body: JSON.stringify(body),
  status,
});

/** Publishes one post through the real adapter of its network and keeps every request it sends. */
export const publishRecorded = (
  input: Partial<Omit<PublishPostInput, "targetOptions">> & {
    readonly targetOptions: TargetOptions;
  },
  reply: (request: SentRequest) => Reply,
  /** The server's own settings, for an adapter that reads them. */
  config?: Parameters<typeof ServerConfigTest>[0],
) => {
  const sent: SentRequest[] = [];
  const http = PublicHttpFake((request) => {
    const text =
      request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
    const recorded: SentRequest = {
      fields: fieldsOf(text),
      headers: request.headers,
      method: request.method,
      text,
      url: Option.getOrElse(HttpClientRequest.toUrl(request), () => new URL(request.url)),
    };
    sent.push(recorded);

    return reply(recorded);
  });

  return Effect.gen(function* () {
    const registry = yield* SocialAdapterRegistry;
    const result = yield* registry
      .get(input.targetOptions.platform)
      .publish({
        credentials: {
          accessToken: Redacted.make("tok_synthetic_options"),
          externalAccountId: "acct_1",
          handle: "northstar",
        },
        media: [],
        text: "Synthetic post",
        ...input,
      })
      .pipe(Effect.result);

    return { result, sent };
  }).pipe(
    Effect.provide(
      SocialAdapterRegistryLive.pipe(
        Layer.provideMerge(
          config === undefined ? http : Layer.merge(http, ServerConfigTest(config)),
        ),
      ),
    ),
  );
};
