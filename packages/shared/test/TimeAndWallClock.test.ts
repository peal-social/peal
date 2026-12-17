import { describe, expect, it } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { isValidOAuthRedirectUri } from "../src/OAuthRedirect.ts";
import { TimeZone } from "../src/TimeZone.ts";
import { LocalTime } from "../src/WallClock.ts";

describe("TimeZone & LocalTime", () => {
  it("accepts canonical IANA names and rejects offsets or misspellings", () => {
    expect(Schema.decodeOption(TimeZone)("America/New_York")).toEqual(
      Option.some(TimeZone.make("America/New_York")),
    );
    expect(Schema.decodeOption(TimeZone)("America/Los_Angeles")).toEqual(
      Option.some(TimeZone.make("America/Los_Angeles")),
    );
    expect(Schema.decodeOption(TimeZone)("+02:00")).toEqual(Option.none());
    expect(Schema.decodeOption(TimeZone)("america/new_york")).toEqual(Option.none());
    expect(Schema.decodeOption(TimeZone)("Mars/Olympus_Mons")).toEqual(Option.none());
  });

  it("validates 24-hour wall-clock minute slots", () => {
    expect(Option.isSome(Schema.decodeOption(LocalTime)({ hour: 9, minute: 30 }))).toBe(true);
    expect(Option.isNone(Schema.decodeOption(LocalTime)({ hour: 24, minute: 0 }))).toBe(true);
    expect(Option.isNone(Schema.decodeOption(LocalTime)({ hour: 9, minute: 60 }))).toBe(true);
  });
});

describe("isValidOAuthRedirectUri", () => {
  it("allows https and loopback http while rejecting credentials, fragments, and non-loopback http", () => {
    expect(isValidOAuthRedirectUri("https://app.example.com/oauth/callback")).toBe(true);
    expect(isValidOAuthRedirectUri("http://localhost:3000/callback")).toBe(true);
    expect(isValidOAuthRedirectUri("http://127.0.0.1:8080/callback")).toBe(true);
    expect(isValidOAuthRedirectUri("http://[::1]:8080/callback")).toBe(true);
    expect(isValidOAuthRedirectUri("http://evil.example.com/callback")).toBe(false);
    expect(isValidOAuthRedirectUri("https://user:pass@app.example.com/callback")).toBe(false);
    expect(isValidOAuthRedirectUri("https://app.example.com/callback#frag")).toBe(false);
    expect(isValidOAuthRedirectUri("not-a-url")).toBe(false);
  });
});
