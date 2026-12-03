import { lookup } from "node:dns/promises";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Dns from "effect/net/Dns";
import * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const codeOf = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }));

const reasonOf = (error: unknown): Dns.DnsErrorReason => {
  const code = Option.match(codeOf(error), { onNone: () => "", onSome: (failure) => failure.code });
  if (code === "ENOTFOUND" || code === "ENODATA" || code === "EAI_NONAME") return "NotFound";
  if (code === "ETIMEOUT" || code === "EAI_AGAIN")
    return code === "EAI_AGAIN" ? "Temporary" : "Timeout";
  if (code === "EBADNAME") return "BadName";
  if (code === "ECONNREFUSED" || code === "EREFUSED") return "Refused";
  if (code === "ESERVFAIL") return "ServerFailure";
  return "Unknown";
};

/**
 * Effect's `Dns` over the runtime's `node:dns` lookup, every address of a
 * name as the system resolver gives them: what the outbound guard checks,
 * under Node (the tests) and Bun (the server) alike.
 */
export const SystemDns = Layer.succeed(
  Dns.Dns,
  Dns.make({
    lookup: (host, family) =>
      Effect.tryPromise({
        try: () =>
          lookup(host, {
            all: true,
            verbatim: true,
            family: family === "IPv4" ? 4 : family === "IPv6" ? 6 : 0,
          }),
        catch: (cause) =>
          new Dns.DnsError({ reason: reasonOf(cause), method: "lookup", hostname: host, cause }),
      }).pipe(
        Effect.map((answers) =>
          answers.flatMap(({ address }) =>
            NetAddress.ipFromString(address).pipe(Result.getSuccess, Option.toArray),
          ),
        ),
      ),
  }),
);
