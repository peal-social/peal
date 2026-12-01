// The home page's code says what Peal really answers: every way in sends
// the same post, the TypeScript calls what the SDK generated from the
// contract exports, the curl calls an operation of the contract's
// document with fields its schema has, and the command line runs a
// command its help lists, with its flags. The highlighted runs give back
// the source, and the theme names only colours tokens.css defines.
import { readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";
import {
  decodeHighlighted,
  highlightedSource,
} from "peal-ui/lib/highlighted-code";
import { describe, expect, it } from "vitest";

import { homeCode } from "../src/code/home-code.ts";
import {
  cliRequest,
  idempotencyKey,
  mcpConfig,
  postText,
  publishResponse,
  publishSnippets,
  requestLanguages,
  socialAccountIds,
  webhookPayload,
} from "../src/code/snippets.ts";
import { pealTheme } from "../src/code/theme.ts";

const packages = path.join(import.meta.dirname, "../..");

const read = (file: string): string =>
  readFileSync(path.join(packages, file), "utf-8");

const tokensFile = read("peal-ui/src/styles/tokens.css");

const Document = Schema.Struct({
  components: Schema.Struct({
    schemas: Schema.Record(
      Schema.String,
      Schema.Struct({
        properties: Schema.optional(
          Schema.Record(Schema.String, Schema.Unknown)
        ),
      })
    ),
  }),
  paths: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Unknown)
  ),
});

const document = Schema.decodeUnknownSync(Schema.fromJsonString(Document))(
  read("peal-contract/out/openapi.json")
);

const propertiesOf = (schema: string): readonly string[] =>
  Object.keys(document.components.schemas[schema]?.properties ?? {});

const snippets = requestLanguages.map((language) => ({
  language,
  ...publishSnippets[language],
}));

const code = await homeCode();

describe("the home page's requests", () => {
  it("shows curl, the command line and the TypeScript SDK", () => {
    expect(requestLanguages).toStrictEqual(["curl", "cli", "typescript"]);
  });

  it.each(snippets)(
    "sends the same post, now, in $language",
    ({ code: source }) => {
      expect(source).toContain(idempotencyKey);
      expect(source).toContain(postText);

      for (const socialAccountId of socialAccountIds) {
        expect(source).toContain(socialAccountId);
      }
    }
  );

  it("calls in TypeScript what the SDK exports", () => {
    const exported = read("peal-sdk/src/generated/sdk.gen.ts");
    const { code: source } = publishSnippets.typescript;

    const imported =
      /import \{(?<names>[^}]+)\} from "@peal-social\/sdk"/u
        .exec(source)
        ?.groups?.["names"]?.split(",")
        .map((name) => name.trim()) ?? [];

    expect(imported).toStrictEqual(["createPeal", "postsCreate"]);
    expect(exported).toContain("export const postsCreate = ");
    expect(read("peal-sdk/src/index.ts")).toContain(
      "export const createPeal = "
    );
    expect(source).toContain('"idempotency-key"');
  });

  it("calls with curl an operation of the contract, with its fields", () => {
    const { code: source } = publishSnippets.curl;

    expect(source).toContain("-X POST https://app.peal.social/api/v1/posts ");
    expect(Object.keys(document.paths["/api/v1/posts"] ?? {})).toContain(
      "post"
    );

    // The Authorization header on a line of its own (packages/peal-skills).
    expect(source).toMatch(/^\s+-H "Authorization: Bearer \$PEAL_API_KEY"/mu);

    for (const field of ["content", "targets", "schedule"]) {
      expect(propertiesOf("NewPost")).toContain(field);
      expect(source).toContain(`"${field}"`);
    }
  });

  it("runs a command the command line lists, with its flags", () => {
    const help = read("peal-cli/out/help.txt");

    const section =
      help
        .split(/^\$ /mu)
        .find((part) => part.startsWith("peal publishing send-post --help")) ??
      "";

    const flags = [...cliRequest.matchAll(/\s(?<flag>--[a-z-]+)/gu)].map(
      (match) => match.groups?.["flag"] ?? ""
    );

    expect(section).not.toBe("");
    expect(flags.length).toBeGreaterThan(0);

    for (const flag of flags) {
      expect(section, flag).toContain(`  ${flag} `);
    }

    // The --json object names each flag the command requires.
    const json = /--json '(?<object>[\s\S]*?)'/u.exec(cliRequest)?.groups?.[
      "object"
    ];

    const fields = Object.keys(
      Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
      )(json ?? "{}")
    );

    const required = [
      ...section.matchAll(/^\s+--(?<flag>[a-z-]+)\b.*Required\./gmu),
    ].map((match) =>
      (match.groups?.["flag"] ?? "").replaceAll(
        /-(?<letter>[a-z])/gu,
        (_, letter: string) => letter.toUpperCase()
      )
    );

    expect(required.length).toBeGreaterThan(0);
    expect(required.filter((flag) => !fields.includes(flag))).toStrictEqual([]);
  });

  it("reads back a post as the contract answers it", () => {
    const answer = Schema.decodeUnknownSync(
      Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
    )(publishResponse);

    expect(Object.keys(answer).toSorted()).toStrictEqual(
      propertiesOf("Post").toSorted()
    );
  });
});

describe("the home page's highlighted code", () => {
  const samples = [
    ...requestLanguages.map((language) => ({
      sample: code.publish.samples.find(({ value }) => value === language),
      source: publishSnippets[language].code,
    })),
    { sample: code.publish.response, source: publishResponse },
    { sample: code.cli, source: cliRequest },
    { sample: code.mcp, source: mcpConfig },
    { sample: code.webhook, source: webhookPayload },
  ];

  it.each(samples)(
    "gives back the source of $sample.filename ($sample.value)",
    ({ sample, source }) => {
      expect(highlightedSource(sample?.highlighted ?? "")).toBe(source);
    }
  );

  it("colours strings and punctuation in every language", () => {
    for (const sample of code.publish.samples) {
      const kinds = new Set(
        decodeHighlighted(sample.highlighted).flatMap((runs) =>
          runs.map((run) => run.kind)
        )
      );

      expect(kinds, sample.value).toContain("string");
      expect(kinds, sample.value).toContain("punctuation");
    }
  });

  it("names only colours tokens.css defines", () => {
    const named = [
      ...JSON.stringify(pealTheme).matchAll(/var\(--(?<name>[a-z-]+)\)/gu),
    ].map((match) => match.groups?.["name"] ?? "");

    expect(named.length).toBeGreaterThan(5);

    for (const name of named) {
      expect(tokensFile, name).toMatch(new RegExp(`--${name}:`, "u"));
    }
  });
});
