import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { TrustedProxyHeader } from "../src/config/ServerConfig.ts";
import {
  makeTestServerConfig,
  productionProxyConfigWarning,
  ServerConfigSchema,
} from "../src/config/ServerConfig.ts";
import { clientAddressOf } from "../src/http/ClientAddress.ts";
import { makeIdentityApp, PASSWORD } from "./identity-harness.ts";

const SOCKET = "172.18.0.9";

const requestWith = (headers: Readonly<Record<string, string>>) =>
  HttpServerRequest.fromWeb(new Request("https://api.peal.example/", { headers })).modify({
    remoteAddress: Option.some(SOCKET),
  });

describe("the address a request comes from", () => {
  const spoofed = {
    "cf-connecting-ip": "198.51.100.7",
    "x-forwarded-for": "192.0.2.1, 203.0.113.9",
  };

  it("is only read from the header of the proxy the server trusts", () => {
    const addressWith = (trusted: TrustedProxyHeader, headers = {}) =>
      Option.getOrNull(clientAddressOf(requestWith(headers), trusted));

    expect(addressWith("cf-connecting-ip", spoofed)).toBe("198.51.100.7");
    // The visitor wrote the first entry, and the proxy added the last.
    expect(addressWith("x-forwarded-for", spoofed)).toBe("203.0.113.9");
    expect(addressWith("none", spoofed)).toBe(SOCKET);
  });

  it("is the other end of the connection when the trusted header is missing or empty", () => {
    const { "cf-connecting-ip": _, ...withoutCloudflare } = spoofed;
    for (const headers of [withoutCloudflare, { "cf-connecting-ip": " " }]) {
      expect(clientAddressOf(requestWith(headers), "cf-connecting-ip")).toEqual(
        Option.some(SOCKET),
      );
    }
  });

  it("leaves out the port, which Better Auth doesn't take for part of an address", () => {
    const read = (value: string) =>
      clientAddressOf(requestWith({ "x-forwarded-for": value }), "x-forwarded-for");

    expect(read("203.0.113.9:4711")).toEqual(Option.some("203.0.113.9"));
    expect(read("[2001:db8::1]:4711")).toEqual(Option.some("2001:db8::1"));
    expect(read("2001:db8::1")).toEqual(Option.some("2001:db8::1"));
  });
});

describe("PEAL_TRUST_PROXY_HEADER", () => {
  const read = (env: Readonly<Record<string, string>>) =>
    ServerConfigSchema.parse(ConfigProvider.fromUnknown(env)).pipe(
      Effect.map((config) => config.trustProxyHeader),
    );

  it.effect("trusts nothing unless it is set, and refuses a header Peal doesn't know", () =>
    Effect.gen(function* () {
      const unset = yield* read({});
      expect(unset).toBe("none");
      const set = yield* read({ PEAL_TRUST_PROXY_HEADER: "x-forwarded-for" });
      expect(set).toBe("x-forwarded-for");
      const typo = yield* Effect.exit(read({ PEAL_TRUST_PROXY_HEADER: "x-real-ip" }));
      expect(Exit.isFailure(typo)).toBe(true);
    }),
  );

  it("is asked for at startup when a proxy serves Peal over https", () => {
    const warns = (overrides: Parameters<typeof makeTestServerConfig>[0]) =>
      Option.isSome(
        productionProxyConfigWarning(makeTestServerConfig({ nodeEnv: "production", ...overrides })),
      );

    expect(warns({})).toBe(true);
    expect(warns({ trustProxyHeader: "x-forwarded-for" })).toBe(false);
    expect(warns({ apiUrl: "http://localhost:3001" })).toBe(false);
    expect(warns({ nodeEnv: "development" })).toBe(false);
  });
});

describe("the address Better Auth counts sign-ins and app registrations under", () => {
  const Sessions = Schema.Array(Schema.Struct({ ipAddress: Schema.NullOr(Schema.String) }));

  const signInAddress = (trustProxyHeader: TrustedProxyHeader) =>
    Effect.gen(function* () {
      const app = yield* makeIdentityApp({ config: { trustProxyHeader } });

      return yield* Effect.promise(async () => {
        const { browser, email } = await app.signUp(`maya-${trustProxyHeader}@northstar.example`);
        const { adapter } = await app.betterAuth.auth.$context;
        await adapter.deleteMany({ model: "session", where: [] });
        const response = await browser.send("/api/auth/sign-in/email", {
          body: { email, password: PASSWORD },
          headers: {
            "cf-connecting-ip": "198.51.100.7",
            "x-forwarded-for": "192.0.2.1, 203.0.113.9",
            "x-peal-client-address": "192.0.2.99",
          },
        });
        expect(response.status).toBe(200);
        const sessions = Schema.decodeUnknownSync(Sessions)(
          await adapter.findMany<object>({ model: "session" }),
        );

        return sessions.map((session) => session.ipAddress);
      });
    }).pipe(Effect.scoped);

  it.live("is the one the trusted proxy names, whatever else the visitor sends", () =>
    Effect.gen(function* () {
      const headers = ["cf-connecting-ip", "x-forwarded-for", "none"] as const;
      const addresses = yield* Effect.forEach(headers, signInAddress, { concurrency: 1 });
      // Better Auth falls back to loopback outside production when it is given no address.
      expect(addresses).toEqual([["198.51.100.7"], ["203.0.113.9"], ["127.0.0.1"]]);
    }),
  );
});
