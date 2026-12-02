import { describe, expect, it } from "vitest";

import { apiRoot, socialAccountOptions } from "../nodes/shared/api";
import {
  asDateText,
  errorDetailsOf,
  readCreatedEndpoint,
  readEndpoint,
  readEventTypes,
  readHttpStatus,
  readLines,
  readPage,
  readPreparedUpload,
  readQueues,
  readSocialAccountPage,
} from "../nodes/shared/parse";

const signed = (url: string) => ({
  expiresAt: "2026-12-01T10:00:00Z",
  headers: { "content-type": "video/mp4" },
  method: "PUT",
  url,
});

describe(readPreparedUpload, () => {
  it("reads one request for a small file", () => {
    const answer = {
      media: { id: "media-1", status: "pending" },
      upload: {
        completeBy: null,
        requests: [
          {
            byteSize: 10,
            partNumber: null,
            request: signed("https://store.example/one"),
          },
        ],
      },
    };

    expect(readPreparedUpload(answer)).toStrictEqual({
      mediaId: "media-1",
      parts: [
        {
          byteSize: 10,
          request: {
            headers: { "content-type": "video/mp4" },
            method: "PUT",
            url: "https://store.example/one",
          },
        },
      ],
    });
  });

  it("reads the parts of a large video in part order", () => {
    const answer = {
      media: { id: "media-2" },
      upload: {
        completeBy: "2026-12-02T10:00:00Z",
        requests: [
          {
            byteSize: 4,
            partNumber: 2,
            request: signed("https://store.example/2"),
          },
          {
            byteSize: 6,
            partNumber: 1,
            request: signed("https://store.example/1"),
          },
        ],
      },
    };

    expect(
      readPreparedUpload(answer)?.parts.map((part) => part.request.url)
    ).toStrictEqual(["https://store.example/1", "https://store.example/2"]);
  });

  it("refuses an answer with a request it can't read", () => {
    const answer = {
      media: { id: "media-3" },
      upload: { requests: [{ byteSize: 4, partNumber: 1 }] },
    };

    expect(readPreparedUpload(answer)).toBeUndefined();
    expect(
      readPreparedUpload({ media: { id: "m" }, upload: { requests: [] } })
    ).toBeUndefined();
    expect(readPreparedUpload({ upload: {} })).toBeUndefined();
  });
});

describe("readSocialAccountPage and socialAccountOptions", () => {
  it("lists social accounts by name, with platform, handle and status", () => {
    const page = readSocialAccountPage({
      items: [
        {
          avatarUrl: null,
          displayName: "Peal",
          handle: "@peal.social",
          id: "a-2",
          label: null,
          login: null,
          platform: "bluesky",
          status: "active",
        },
        {
          displayName: null,
          handle: "pealsocial",
          id: "a-1",
          label: "Brand",
          platform: "googleBusiness",
          status: "reconnectNeeded",
        },
        { handle: "no-id" },
      ],
      nextCursor: "next",
    });

    expect(page.nextCursor).toBe("next");
    expect(socialAccountOptions(page.items)).toStrictEqual([
      {
        description:
          "Google Business Profile, @pealsocial. Needs reconnecting.",
        name: "Brand (Google Business Profile)",
        value: "a-1",
      },
      {
        description: "Bluesky, @peal.social. Connected.",
        name: "Peal (Bluesky)",
        value: "a-2",
      },
    ]);
  });
});

describe(readQueues, () => {
  it("lists queues by name", () => {
    expect(
      readQueues({
        items: [
          { id: "q-2", name: "Weekdays", timeZone: "Europe/Paris" },
          { id: "q-1", name: "Evenings" },
          { name: "no id" },
        ],
      })
    ).toStrictEqual([
      { name: "Evenings", value: "q-1" },
      { name: "Weekdays", value: "q-2" },
    ]);
  });
});

describe(readLines, () => {
  it("reads one JSON object a line, skipping blank lines", () => {
    expect(
      readLines('{"day":"2026-12-01","posts":2}\n\n{"day":"2026-12-02"}\n')
    ).toStrictEqual([{ day: "2026-12-01", posts: 2 }, { day: "2026-12-02" }]);
    expect(readLines("")).toStrictEqual([]);
  });

  it("refuses a line that is not a JSON object", () => {
    expect(() => readLines("[1]")).toThrow("line 1");
  });
});

describe(readPage, () => {
  it("reads items and the next cursor, null on the last page", () => {
    expect(
      readPage({ items: [{ id: "a" }, 3], nextCursor: "next" })
    ).toStrictEqual({
      items: [{ id: "a" }],
      nextCursor: "next",
    });
    expect(
      readPage({ items: [], nextCursor: null }).nextCursor
    ).toBeUndefined();
  });
});

describe("webhook endpoints", () => {
  it("reads the endpoint and the secret Peal answers once", () => {
    expect(
      readCreatedEndpoint({
        secret: "whsec_synthetic",
        webhook: { id: "wh-1", url: "https://n8n.example/webhook" },
      })
    ).toStrictEqual({ id: "wh-1", secret: "whsec_synthetic" });
    expect(readCreatedEndpoint({ webhook: { id: "wh-1" } })).toBeUndefined();
  });

  it("reads an endpoint's address, events, social accounts and status", () => {
    expect(
      readEndpoint({
        eventTypes: ["post.published", 2],
        socialAccountIds: ["acc_synthetic"],
        status: "disabled",
        url: "https://n8n.example/webhook",
      })
    ).toStrictEqual({
      eventTypes: ["post.published"],
      socialAccountIds: ["acc_synthetic"],
      status: "disabled",
      url: "https://n8n.example/webhook",
    });
  });

  it("lists the event types Peal offers, by type, with what each means", () => {
    expect(
      readEventTypes({
        items: [
          { description: "A post went live", type: "post.published" },
          { type: "media.ready" },
          { description: "No type" },
        ],
      })
    ).toStrictEqual([
      { name: "media.ready", value: "media.ready" },
      {
        description: "A post went live",
        name: "post.published",
        value: "post.published",
      },
    ]);
  });
});

describe("errors", () => {
  it("reads the status n8n's errors carry", () => {
    expect(readHttpStatus({ httpCode: "404" })).toBe(404);
    expect(readHttpStatus({ response: { status: 409 } })).toBe(409);
    expect(readHttpStatus(new Error("offline"))).toBeUndefined();
  });

  it("keeps an error's details, or its text", () => {
    expect(errorDetailsOf({ message: "Not found" })).toStrictEqual({
      message: "Not found",
    });
    expect(errorDetailsOf("refused")).toStrictEqual({ message: "refused" });
  });
});

describe(apiRoot, () => {
  it("adds the API's path to the server, without a double slash", () => {
    expect(apiRoot("https://peal.example.com/")).toBe(
      "https://peal.example.com/api/v1"
    );
    expect(apiRoot("")).toBe("https://app.peal.social/api/v1");
  });
});

describe(asDateText, () => {
  it("reads strings, dates and Luxon-like date times as text", () => {
    expect(asDateText("2026-12-01T09:30")).toBe("2026-12-01T09:30");
    expect(asDateText(new Date("2026-12-01T08:30:00Z"))).toBe(
      "2026-12-01T08:30:00.000Z"
    );
    expect(asDateText({ toISO: () => "2026-12-01T09:30:00.000+01:00" })).toBe(
      "2026-12-01T09:30:00.000+01:00"
    );
  });

  it("reads anything else as nothing", () => {
    expect(asDateText(42)).toBe("");
    expect(asDateText(new Date(Number.NaN))).toBe("");
  });
});
