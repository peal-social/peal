/**
 * Populates a local `peal-server:dev` instance (started with `PEAL_TEST_ROUTES=on`)
 * with rich synthetic data across workspaces, channels, media, tags, posts
 * (published, scheduled across the month, drafts, and failed), inbox threads,
 * analytics snapshots, agent skills, invitations, API keys, and webhooks so
 * every screen in `peal-web` can be explored immediately.
 *
 * Usage:
 *   PEAL_TEST_ROUTES=on AUTH_REQUIRE_EMAIL_VERIFICATION=false \
 *     PUBLIC_URL=http://localhost:3001 bun nx run peal-server:dev
 *   bun nx run peal-server:seed
 *
 * Optional env overrides:
 *   PEAL_URL=http://localhost:8787
 *   PEAL_SEED_EMAIL=demo@peal.test
 *   PEAL_SEED_PASSWORD=demo-password-1234
 *   PEAL_SEED_NAME="Alex Rivera"
 *
 * Synthetic data only.
 */
import * as Domain from "@alchemy.run/domain";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Email, InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug, WorkspaceName } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { Instructions, SkillId, SkillName } from "peal-domain-agent/Skill/Skill";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { TimeZone as BlogTimeZone } from "peal-domain-blogs/Schedule/TimeZone";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { SocialAccountSetId } from "peal-domain-publishing/Set/SocialAccountSet.id";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { type Colour } from "peal-domain-publishing/Tag/CreateTag.command";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { type Role } from "peal-domain-shared/Role";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { Label } from "peal-domain-social-accounts/Account/Profile";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { type Platform } from "peal-domain-social-accounts/Platform";
import { asBrowser, issueKey, originOf, type Owner } from "./accounts.ts";
import { ScriptFailed } from "./ScriptFailed.ts";

declare const process: {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
};

const baseUrl = (process.argv[2] ?? process.env["PEAL_URL"] ?? "http://localhost:8787").replace(
  /\/$/u,
  "",
);
const trustedOrigin = originOf(process.env["PUBLIC_URL"] ?? "http://localhost:3001");
const seedEmail = process.env["PEAL_SEED_EMAIL"] ?? "demo@peal.test";
const seedPassword = process.env["PEAL_SEED_PASSWORD"] ?? "demo-password-1234";
const seedName = process.env["PEAL_SEED_NAME"] ?? "Alex Rivera";
const utcZone = TimeZone.make("UTC");

const JsonText = Schema.fromJsonString(Schema.Json);

const AuthResponse = Schema.Struct({
  user: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.String) })),
});

const ConnectedResponse = Schema.Struct({
  socialAccountId: Schema.String,
});

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const adler32 = (bytes: Uint8Array): number => {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
};

const writeU32 = (out: Uint8Array, offset: number, value: number): void => {
  out[offset] = (value >>> 24) & 0xff;
  out[offset + 1] = (value >>> 16) & 0xff;
  out[offset + 2] = (value >>> 8) & 0xff;
  out[offset + 3] = value & 0xff;
};

const pngChunk = (type: string, data: Uint8Array): Uint8Array => {
  const chunk = new Uint8Array(12 + data.length);
  writeU32(chunk, 0, data.length);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  writeU32(chunk, 8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
};

/** Builds a valid uncompressed RGB PNG gradient thumbnail with zero external dependencies. */
const makeGradientPng = (
  width: number,
  height: number,
  from: readonly [number, number, number],
  to: readonly [number, number, number],
): Uint8Array => {
  const rowBytes = 1 + width * 3;
  const raw = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowBytes;
    raw[rowStart] = 0;
    const ty = height > 1 ? y / (height - 1) : 0;
    for (let x = 0; x < width; x += 1) {
      const tx = width > 1 ? x / (width - 1) : 0;
      const t = tx * 0.65 + ty * 0.35;
      const idx = rowStart + 1 + x * 3;
      raw[idx] = Math.round(from[0] + (to[0] - from[0]) * t);
      raw[idx + 1] = Math.round(from[1] + (to[1] - from[1]) * t);
      raw[idx + 2] = Math.round(from[2] + (to[2] - from[2]) * t);
    }
  }

  // Wrap raw scanlines in uncompressed zlib stored blocks (max 65535 bytes per block).
  const blocks: Array<Uint8Array> = [];
  for (let offset = 0; offset < raw.length; offset += 65535) {
    const slice = raw.subarray(offset, Math.min(raw.length, offset + 65535));
    const isFinal = offset + slice.length >= raw.length ? 1 : 0;
    const len = slice.length;
    const nlen = ~len & 0xffff;
    const block = new Uint8Array(5 + len);
    block[0] = isFinal;
    block[1] = len & 0xff;
    block[2] = (len >>> 8) & 0xff;
    block[3] = nlen & 0xff;
    block[4] = (nlen >>> 8) & 0xff;
    block.set(slice, 5);
    blocks.push(block);
  }
  const zlibLength = 2 + blocks.reduce((sum, b) => sum + b.length, 0) + 4;
  const zlib = new Uint8Array(zlibLength);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let cursor = 2;
  for (const block of blocks) {
    zlib.set(block, cursor);
    cursor += block.length;
  }
  writeU32(zlib, cursor, adler32(raw));

  const ihdr = new Uint8Array(13);
  writeU32(ihdr, 0, width);
  writeU32(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of chunks) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
};

const postJson = <T>(path: string, headers: globalThis.Record<string, string>, body: T) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const request = HttpClientRequest.post(`${baseUrl}${path}`, {
      headers: { ...headers, "content-type": "application/json", origin: trustedOrigin },
    }).pipe(HttpClientRequest.bodyJsonUnsafe(body));
    const response = yield* client.execute(request);
    const text = yield* response.text;
    const parsed =
      text === ""
        ? null
        : yield* Schema.decodeEffect(JsonText)(text).pipe(
            Effect.orElseSucceed((): Schema.Json => text),
          );

    return { status: response.status, cookies: response.cookies, body: parsed };
  }).pipe(Effect.provide(FetchHttpClient.layer));

const signUpOrSignIn = Effect.gen(function* () {
  const up = yield* postJson(
    "/api/auth/sign-up/email",
    {},
    {
      name: seedName,
      email: seedEmail,
      password: seedPassword,
    },
  );
  const response =
    up.status === 200
      ? up
      : yield* postJson(
          "/api/auth/sign-in/email",
          {},
          {
            email: seedEmail,
            password: seedPassword,
          },
        );
  const decoded = Schema.decodeUnknownOption(AuthResponse)(response.body);
  const userId = Option.flatMap(decoded, (value) => Option.fromUndefinedOr(value.user?.id));
  if (response.status !== 200 || Option.isNone(userId)) {
    return yield* ScriptFailed.make({
      message: `Unable to sign up or sign in ${seedEmail} (status ${response.status})`,
    });
  }

  return {
    userId: UserId.make(userId.value),
    headers: {
      cookie: Cookies.toCookieHeader(response.cookies),
      origin: trustedOrigin,
    },
  };
});

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: done, times: 120 }));

const ensureWorkspace = (
  person: { readonly userId: UserId; readonly headers: globalThis.Record<string, string> },
  workspaceId: WorkspaceId,
  name: string,
  slug: string,
) =>
  Effect.gen(function* () {
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        {
          workspaceId,
          name: WorkspaceName.make(name),
          slug: Slug.make(slug),
        },
        { consistency: "strong" },
      )
      .pipe(Effect.ignore);
  }).pipe(
    Effect.provide(
      AccessApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/access`)),
        Layer.provide(asBrowser(person.headers)),
      ),
    ),
  );

const connectAccount = (
  headers: globalThis.Record<string, string>,
  workspaceId: WorkspaceId,
  platform: Platform,
  platformAccountId: string,
  handle: string,
) =>
  Effect.gen(function* () {
    const res = yield* postJson("/test/connect", headers, {
      workspaceId,
      platform,
      platformAccountId,
      handle,
    });
    const decoded = Schema.decodeUnknownOption(ConnectedResponse)(res.body);
    if (res.status !== 200 || Option.isNone(decoded)) {
      return yield* ScriptFailed.make({
        message: `POST /test/connect (${platform}) failed with ${res.status}. Is peal-server:dev running with PEAL_TEST_ROUTES=on?`,
      });
    }

    return SocialAccountId.make(decoded.value.socialAccountId);
  });

const seedPrimaryWorkspace = (person: {
  readonly userId: UserId;
  readonly headers: globalThis.Record<string, string>;
}) =>
  Effect.gen(function* () {
    const workspaceId = WorkspaceId.make("ws-north-studio");
    yield* ensureWorkspace(person, workspaceId, "North Studio", "north-studio");

    const browserHeaders: globalThis.Record<string, string> = {
      ...person.headers,
      "peal-workspace": workspaceId,
    };
    const owner: Owner = { userId: person.userId, headers: browserHeaders };

    const apiKey = yield* issueKey(baseUrl, owner, "CI Publishing Bot", [
      "social-accounts:read",
      "social-accounts:connect",
      "media:read",
      "media:upload",
      "post:read",
      "post:create",
      "post:schedule",
      "post:update",
      "post:publish",
      "webhooks:read",
      "webhooks:manage",
      "inbox:read",
      "inbox:reply",
      "analytics:read",
      "billing:read",
      "audit-logs:read",
    ]);
    yield* issueKey(baseUrl, owner, "Analytics Read-Only", ["analytics:read", "post:read"]);

    const keyHeaders: globalThis.Record<string, string> = {
      authorization: `Bearer ${apiKey}`,
      "peal-workspace": workspaceId,
    };

    // Webhooks
    yield* postJson("/api/webhooks/endpoints", keyHeaders, {
      url: "https://receiver.fake.invalid/hooks/publishing",
      eventTypes: ["post.published", "post.scheduled", "post.failed", "social_account.connected"],
    }).pipe(Effect.ignore);
    yield* postJson("/api/webhooks/endpoints", keyHeaders, {
      url: "https://receiver.fake.invalid/hooks/analytics",
      eventTypes: ["post.published"],
    }).pipe(Effect.ignore);

    // Ensure fake platform is answering cleanly before connecting and publishing
    yield* postJson("/test/platform", {}, { _tag: "answer" });

    // Connect 7 distinct channels
    const mastodonId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "mastodon",
      "north-masto-1",
      "@northstudio@mastodon.example",
    );
    const blueskyId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "bluesky",
      "did:plc:northstudio01",
      "northstudio.bsky.social",
    );
    const xId = yield* connectAccount(keyHeaders, workspaceId, "x", "x-north-1", "@northstudio");
    const linkedinId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "linkedin",
      "li-north-1",
      "north-studio",
    );
    const instagramId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "instagram",
      "ig-north-1",
      "@north.studio",
    );
    const youtubeId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "youtube",
      "yt-north-1",
      "@NorthStudioChannel",
    );
    const threadsId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "threads",
      "th-north-1",
      "@north.studio.threads",
    );

    // Connect 3 blog site destinations (WordPress, DEV, Hashnode)
    const wordpressId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "wordpress",
      "wp-north-journal",
      "journal.northstudio.example",
    );
    const devtoId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "devto",
      "devto-north-eng",
      "@northstudio",
    );
    const hashnodeId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "hashnode",
      "hn-north-blog",
      "blog.northstudio.example",
    );

    const domainClients = Layer.mergeAll(
      SocialAccountsApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/social-accounts`)),
      ),
      MediaApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/media`))),
      PublishingApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/publishing`)),
      ),
      BlogsApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/blogs`))),
      InboxApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/inbox`))),
    ).pipe(Layer.provide(FetchHttpClient.layer));

    const browserClients = Layer.mergeAll(
      AccessApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/access`))),
      AgentApi.layerClient.pipe(Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/agent`))),
      ShortLinksApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/short-links`)),
      ),
    ).pipe(Layer.provide(asBrowser(browserHeaders)));

    // Customize channel labels + disable one channel so Disabled filter has data
    yield* Effect.gen(function* () {
      const accounts = yield* SocialAccountsApi.Client;
      yield* accounts
        .RenameAccount(
          { accountId: mastodonId, label: Label.make("Community Fediverse") },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* accounts
        .RenameAccount(
          { accountId: blueskyId, label: Label.make("Product Updates") },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* accounts
        .RenameAccount(
          { accountId: linkedinId, label: Label.make("Company Page") },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* accounts
        .RenameAccount(
          { accountId: threadsId, label: Label.make("Archive Handle") },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* accounts
        .RenameAccount(
          { accountId: wordpressId, label: Label.make("North Journal") },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* accounts
        .RenameAccount(
          { accountId: devtoId, label: Label.make("DEV Engineering") },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* accounts
        .RenameAccount(
          { accountId: hashnodeId, label: Label.make("Hashnode Changelog") },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* accounts
        .DisableAccount({ accountId: threadsId }, { headers: keyHeaders })
        .pipe(Effect.ignore);
    }).pipe(Effect.provide(domainClients));

    // Upload 5 real gradient PNG media assets
    const mediaSpecs: ReadonlyArray<{
      readonly id: string;
      readonly fileName: string;
      readonly from: readonly [number, number, number];
      readonly to: readonly [number, number, number];
    }> = [
      {
        id: "asset-launch-hero",
        fileName: "launch-hero.png",
        from: [65, 94, 238],
        to: [139, 92, 246],
      },
      {
        id: "asset-release-card",
        fileName: "release-notes-card.png",
        from: [16, 185, 129],
        to: [14, 165, 233],
      },
      {
        id: "asset-team-offsite",
        fileName: "team-offsite.png",
        from: [245, 158, 11],
        to: [239, 68, 68],
      },
      {
        id: "asset-q4-recap",
        fileName: "quarterly-recap.png",
        from: [30, 41, 59],
        to: [71, 85, 105],
      },
      {
        id: "asset-changelog-banner",
        fileName: "changelog-banner.png",
        from: [236, 72, 153],
        to: [99, 102, 241],
      },
    ];

    const assetIds = yield* Effect.gen(function* () {
      const media = yield* MediaApi.Client;
      const uploaded: Array<MediaAssetId> = [];

      for (const spec of mediaSpecs) {
        const assetId = MediaAssetId.make(spec.id);
        const bytes = makeGradientPng(160, 120, spec.from, spec.to);
        const created = yield* media
          .CreateUpload(
            {
              assetId,
              workspaceId,
              contentType: "image/png",
              byteSize: bytes.byteLength,
              fileName: spec.fileName,
            },
            { headers: keyHeaders },
          )
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );

        if (created) {
          const target = yield* media.Target({ assetId }, { headers: keyHeaders });
          if (target._tag === "Single") {
            yield* HttpClient.execute(
              HttpClientRequest.put(target.request.url).pipe(
                HttpClientRequest.setHeaders(target.request.headers),
                HttpClientRequest.bodyUint8Array(bytes, "image/png"),
              ),
            ).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);
            yield* media.CompleteUpload({ assetId, workspaceId }, { headers: keyHeaders });
            yield* waitFor(
              media.Details.get(assetId, { headers: keyHeaders }),
              (file) => file?.status === "ready",
            );
          }
        }
        uploaded.push(assetId);
      }

      return uploaded;
    }).pipe(Effect.provide(domainClients));

    const [heroAsset, releaseAsset, offsiteAsset, recapAsset, bannerAsset] = assetIds;

    // Seed tags, posts (published, failed, scheduled across the month, drafts), and inbox threads
    yield* Effect.gen(function* () {
      const publishing = yield* PublishingApi.Client;
      const inbox = yield* InboxApi.Client;
      const now = yield* DateTime.now;

      const tagSpecs: ReadonlyArray<{
        readonly id: string;
        readonly name: string;
        readonly colour: Colour;
      }> = [
        { id: "tag-launch", name: "Launch", colour: "blue" },
        { id: "tag-changelog", name: "Changelog", colour: "purple" },
        { id: "tag-community", name: "Community", colour: "green" },
        { id: "tag-behind-scenes", name: "Behind the Scenes", colour: "amber" },
        { id: "tag-urgent", name: "Urgent", colour: "red" },
      ];
      for (const tag of tagSpecs) {
        yield* publishing
          .CreateTag(
            {
              tagId: TagId.make(tag.id),
              workspaceId,
              name: tag.name,
              colour: tag.colour,
            },
            { headers: keyHeaders },
          )
          .pipe(Effect.ignore);
      }

      // Seed Publishing queue, signature, and connection set
      yield* publishing
        .CreateQueue(
          {
            queueId: QueueId.make("que-weekday-morning"),
            workspaceId,
            name: "Weekday Morning",
            isDefault: true,
            week: [
              { day: "monday", time: { hour: 9, minute: 0 } },
              { day: "wednesday", time: { hour: 9, minute: 0 } },
              { day: "friday", time: { hour: 9, minute: 0 } },
            ],
            timeZone: utcZone,
            socialAccountIds: [mastodonId, blueskyId, linkedinId],
          },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* publishing
        .CreateSignature(
          {
            signatureId: SignatureId.make("sig-changelog-footer"),
            workspaceId,
            name: "Changelog Footer",
            text: "Read the full release notes at peal.social",
            scope: { _tag: "workspace" },
            isDefault: true,
          },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);
      yield* publishing
        .CreateSocialAccountSet(
          {
            setId: SocialAccountSetId.make("set-core-launch"),
            workspaceId,
            name: "Core Launch Channels",
            socialAccountIds: [mastodonId, blueskyId, linkedinId],
            options: [],
          },
          { headers: keyHeaders },
        )
        .pipe(Effect.ignore);

      // 1. Published posts (4 posts -> triggers Analytics tracking + Inbox threads + Webhooks)
      const publishedSpecs: ReadonlyArray<{
        readonly id: string;
        readonly text: string;
        readonly channels: ReadonlyArray<SocialAccountId>;
        readonly media: ReadonlyArray<MediaAssetId>;
        readonly tags: ReadonlyArray<string>;
        readonly comments: ReadonlyArray<string>;
      }> = [
        {
          id: "post-pub-launch",
          text: "Introducing our spring release: faster scheduling workflows, crisp dark mode, and unified team inbox across every connected network.",
          channels: [mastodonId, blueskyId, linkedinId],
          media: heroAsset === undefined ? [] : [heroAsset],
          tags: ["tag-launch"],
          comments: [
            "Congrats on the release! Does the unified inbox support multi-workspace switching too?",
            "The keyboard shortcuts feel super snappy so far.",
          ],
        },
        {
          id: "post-pub-changelog",
          text: "Changelog #42 is live: calendar week view, drag-to-resize inspector panes, and instant optimistic toggles when managing channels.",
          channels: [mastodonId, xId],
          media: releaseAsset === undefined ? [] : [releaseAsset],
          tags: ["tag-changelog"],
          comments: ["Week view on the calendar was our top request — thank you!"],
        },
        {
          id: "post-pub-community",
          text: "Quick question for teams scheduling across 5+ channels: do you prefer grouping your queue by status or by target channel?",
          channels: [blueskyId, instagramId],
          media: offsiteAsset === undefined ? [] : [offsiteAsset],
          tags: ["tag-community"],
          comments: [
            "Grouping by status during review, then switching to calendar view before Monday.",
            "Status grouping in list view + board layout for launch weeks!",
          ],
        },
        {
          id: "post-pub-recap",
          text: "Monthly engineering recap: how we kept end-to-end publishing latency under 400ms while validating every payload with Effect Schema.",
          channels: [linkedinId, youtubeId],
          media: recapAsset === undefined ? [] : [recapAsset],
          tags: ["tag-behind-scenes"],
          comments: ["Would love a deeper write-up on how you structure optimistic rollback."],
        },
      ];

      const publishedTargets: Array<{
        readonly targetId: PostTargetId;
        readonly platformPostId: string;
        readonly comments: ReadonlyArray<string>;
      }> = [];

      for (const spec of publishedSpecs) {
        const postId = PostId.make(spec.id);
        const targets = spec.channels.map((socialAccountId, idx) => ({
          targetId: PostTargetId.make(`target-${spec.id}-${idx + 1}`),
          socialAccountId,
        }));
        const sent = yield* publishing
          .SendPost(
            {
              postId,
              workspaceId,
              content: { parts: [{ text: spec.text, media: [...spec.media], delaySeconds: 0 }] },
              targets,
              when: {
                _tag: "Instant",
                at: DateTime.add(now, { seconds: 1 }),
                timeZone: utcZone,
              },
              queueId: null,
              allowDuplicate: false,
            },
            { headers: keyHeaders, consistency: "strong" },
          )
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );

        if (sent) {
          yield* publishing
            .TagPost(
              { postId, workspaceId, tagIds: spec.tags.map((id) => TagId.make(id)) },
              { headers: keyHeaders },
            )
            .pipe(Effect.ignore);
          const finished = yield* waitFor(
            publishing.Details.get(postId, { headers: keyHeaders }),
            (state) => state?._tag === "Created" && state.status._tag === "Finished",
          );
          if (finished?._tag === "Created") {
            const firstTarget = finished.targets[0];
            if (
              firstTarget?.status._tag === "Published" &&
              firstTarget.status.platformPostId !== null
            ) {
              publishedTargets.push({
                targetId: firstTarget.targetId,
                platformPostId: firstTarget.status.platformPostId,
                comments: spec.comments,
              });
            }
          }
        }
      }

      // 2. One Failed post (temporarily switch fake platform to refuse, then restore answer)
      yield* postJson("/test/platform", {}, { _tag: "refuse" });
      const failedPostId = PostId.make("post-failed-token");
      const failedSent = yield* publishing
        .SendPost(
          {
            postId: failedPostId,
            workspaceId,
            content: {
              parts: [
                {
                  text: "Partner spotlight thread — scheduled release announcement waiting on platform retry.",
                  media: [],
                  delaySeconds: 0,
                },
              ],
            },
            targets: [
              { targetId: PostTargetId.make("target-post-failed-1"), socialAccountId: xId },
            ],
            when: {
              _tag: "Instant",
              at: DateTime.add(now, { seconds: 1 }),
              timeZone: utcZone,
            },
            queueId: null,
            allowDuplicate: false,
          },
          { headers: keyHeaders, consistency: "strong" },
        )
        .pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      if (failedSent) {
        yield* waitFor(
          publishing.Details.get(failedPostId, { headers: keyHeaders }),
          (state) => state?._tag === "Created" && state.status._tag === "Finished",
        );
        yield* publishing
          .TagPost(
            { postId: failedPostId, workspaceId, tagIds: [TagId.make("tag-urgent")] },
            { headers: keyHeaders },
          )
          .pipe(Effect.ignore);
      }
      yield* postJson("/test/platform", {}, { _tag: "answer" });

      // 3. Scheduled posts spread across the next 14 days (for Calendar Month/Week/Agenda)
      const scheduledSpecs: ReadonlyArray<{
        readonly id: string;
        readonly daysAhead: number;
        readonly hoursOffset: number;
        readonly parts: ReadonlyArray<{
          readonly text: string;
          readonly media: ReadonlyArray<MediaAssetId>;
        }>;
        readonly channels: ReadonlyArray<SocialAccountId>;
        readonly tags: ReadonlyArray<string>;
      }> = [
        {
          id: "post-sched-1",
          daysAhead: 0,
          hoursOffset: 3,
          parts: [
            {
              text: "Live demo stream starts in 3 hours — join us to see multi-channel scheduling and inbox triage in action.",
              media: bannerAsset === undefined ? [] : [bannerAsset],
            },
          ],
          channels: [mastodonId, blueskyId, xId],
          tags: ["tag-launch"],
        },
        {
          id: "post-sched-2",
          daysAhead: 1,
          hoursOffset: 2,
          parts: [
            {
              text: "Tip of the week: press F on any collection screen to jump straight into faceted filtering, or Cmd+K for quick actions.",
              media: [],
            },
          ],
          channels: [blueskyId, linkedinId],
          tags: ["tag-community"],
        },
        {
          id: "post-sched-3",
          daysAhead: 2,
          hoursOffset: 5,
          parts: [
            {
              text: "Part 1/2: How we design calm, high-density interfaces without visual clutter.",
              media: heroAsset === undefined ? [] : [heroAsset],
            },
            {
              text: "Part 2/2: Consistent 0.5px hairlines, LCH surface ladders, and GPU-only transitions keep every pane feeling instant.",
              media: [],
            },
          ],
          channels: [mastodonId, xId],
          tags: ["tag-behind-scenes"],
        },
        {
          id: "post-sched-4",
          daysAhead: 4,
          hoursOffset: 1,
          parts: [
            {
              text: "New media uploader benchmarks: streaming direct to signed storage targets with automatic probe metadata.",
              media: releaseAsset === undefined ? [] : [releaseAsset],
            },
          ],
          channels: [linkedinId, youtubeId],
          tags: ["tag-changelog"],
        },
        {
          id: "post-sched-5",
          daysAhead: 6,
          hoursOffset: 4,
          parts: [
            {
              text: "Behind the scenes from our autumn planning offsite — sketching the next quarter's roadmap together.",
              media: offsiteAsset === undefined ? [] : [offsiteAsset],
            },
          ],
          channels: [instagramId, blueskyId],
          tags: ["tag-behind-scenes"],
        },
        {
          id: "post-sched-6",
          daysAhead: 9,
          hoursOffset: 2,
          parts: [
            {
              text: "Customer story: how a distributed editorial team cut weekly publishing review time in half.",
              media: recapAsset === undefined ? [] : [recapAsset],
            },
          ],
          channels: [linkedinId, mastodonId],
          tags: ["tag-community"],
        },
        {
          id: "post-sched-7",
          daysAhead: 12,
          hoursOffset: 6,
          parts: [
            {
              text: "Save the date: Q1 product roadmap Q&A and open community office hours next Friday.",
              media: bannerAsset === undefined ? [] : [bannerAsset],
            },
          ],
          channels: [mastodonId, blueskyId, xId, linkedinId],
          tags: ["tag-launch", "tag-community"],
        },
      ];

      for (const spec of scheduledSpecs) {
        const postId = PostId.make(spec.id);
        const at = DateTime.add(now, { days: spec.daysAhead, hours: spec.hoursOffset });
        yield* publishing
          .SendPost(
            {
              postId,
              workspaceId,
              content: {
                parts: spec.parts.map((part, idx) => ({
                  text: part.text,
                  media: [...part.media],
                  delaySeconds: idx === 0 ? 0 : 10,
                })),
              },
              targets: spec.channels.map((socialAccountId, idx) => ({
                targetId: PostTargetId.make(`target-${spec.id}-${idx + 1}`),
                socialAccountId,
              })),
              when: { _tag: "Instant", at, timeZone: utcZone },
              queueId: null,
              allowDuplicate: false,
            },
            { headers: keyHeaders, consistency: "strong" },
          )
          .pipe(Effect.ignore);
        yield* publishing
          .TagPost(
            { postId, workspaceId, tagIds: spec.tags.map((id) => TagId.make(id)) },
            { headers: keyHeaders },
          )
          .pipe(Effect.ignore);
      }

      // 4. Draft posts (6 rich drafts)
      const draftSpecs: ReadonlyArray<{
        readonly id: string;
        readonly parts: ReadonlyArray<{
          readonly text: string;
          readonly media: ReadonlyArray<MediaAssetId>;
        }>;
        readonly channels: ReadonlyArray<SocialAccountId>;
        readonly tags: ReadonlyArray<string>;
      }> = [
        {
          id: "post-draft-1",
          parts: [
            {
              text: "Draft: Deep dive on webhook signing and idempotent retries for reliable social automation.",
              media: bannerAsset === undefined ? [] : [bannerAsset],
            },
          ],
          channels: [linkedinId, mastodonId],
          tags: ["tag-changelog"],
        },
        {
          id: "post-draft-2",
          parts: [
            {
              text: "Draft: Visual comparison of our light and dark themes — feedback welcome before we publish the design notes.",
              media: heroAsset === undefined ? [] : [heroAsset],
            },
          ],
          channels: [blueskyId, instagramId],
          tags: ["tag-behind-scenes"],
        },
        {
          id: "post-draft-3",
          parts: [
            {
              text: "Draft thread 1/2: Why we moved our web client to Effect UI with compile-time schema codecs.",
              media: [],
            },
            {
              text: "Draft thread 2/2: Zero ad-hoc state synchronization and deterministic tests from day one.",
              media: [],
            },
          ],
          channels: [xId, blueskyId],
          tags: ["tag-behind-scenes", "tag-launch"],
        },
        {
          id: "post-draft-4",
          parts: [
            {
              text: "Draft: Short video script outline for the YouTube channel walkthrough (needs final thumbnail).",
              media: [],
            },
          ],
          channels: [youtubeId],
          tags: ["tag-launch"],
        },
        {
          id: "post-draft-5",
          parts: [
            {
              text: "Draft: Year-end community thank-you note highlighting our top contributors and open-source PRs.",
              media: offsiteAsset === undefined ? [] : [offsiteAsset],
            },
          ],
          channels: [mastodonId, blueskyId, linkedinId],
          tags: ["tag-community"],
        },
        {
          id: "post-draft-6",
          parts: [
            {
              text: "Draft: Quick reminder to rotate API keys and review workspace member roles ahead of the holiday freeze.",
              media: [],
            },
          ],
          channels: [linkedinId],
          tags: ["tag-urgent"],
        },
      ];

      for (const spec of draftSpecs) {
        const postId = PostId.make(spec.id);
        yield* publishing
          .CreatePost(
            {
              postId,
              workspaceId,
              content: {
                parts: spec.parts.map((part, idx) => ({
                  text: part.text,
                  media: [...part.media],
                  delaySeconds: idx === 0 ? 0 : 10,
                })),
              },
              targets: spec.channels.map((socialAccountId, idx) => ({
                targetId: PostTargetId.make(`target-${spec.id}-${idx + 1}`),
                socialAccountId,
              })),
            },
            { headers: keyHeaders, consistency: "strong" },
          )
          .pipe(Effect.ignore);
        yield* publishing
          .TagPost(
            { postId, workspaceId, tagIds: spec.tags.map((id) => TagId.make(id)) },
            { headers: keyHeaders },
          )
          .pipe(Effect.ignore);
      }

      // 5. Plant Inbox comments across the published posts + run comment sweep + reply to first comment
      let commentIdx = 0;
      for (const item of publishedTargets) {
        const threadId = ThreadId.make(item.targetId);
        yield* waitFor(inbox.Threads({}, { headers: keyHeaders }), (page) =>
          page.entries.some((row) => row.threadId === threadId),
        ).pipe(Effect.ignore);

        for (const text of item.comments) {
          commentIdx += 1;
          yield* postJson(
            "/test/inbox/comments",
            {},
            {
              platformPostId: item.platformPostId,
              platformCommentId: `seed-comment-${commentIdx}`,
              text,
            },
          ).pipe(Effect.ignore);
        }
      }
      yield* postJson("/test/jobs/inboxComments", {}, {}).pipe(Effect.ignore);

      const firstPublished = publishedTargets[0];
      if (firstPublished !== undefined) {
        const threadId = ThreadId.make(firstPublished.targetId);
        const comments = yield* waitFor(
          inbox.Comments({ threadId }, { headers: keyHeaders }),
          (page) => page.entries.length >= 1,
        ).pipe(Effect.orElseSucceed(() => ({ entries: [] })));
        const firstComment = comments.entries[0];
        if (firstComment !== undefined) {
          yield* inbox
            .ReplyToComment(
              {
                commentId: firstComment.commentId,
                text: "Yes! Every workspace has its own isolated inbox stream and switcher.",
              },
              { headers: keyHeaders },
            )
            .pipe(Effect.ignore);
        }
      }
    }).pipe(Effect.provide(domainClients));

    // Seed Team Invitations + Agent Skills + Short Links default using owner browser session
    yield* Effect.gen(function* () {
      const access = yield* AccessApi.Client;
      const agent = yield* AgentApi.Client;
      const shortLinks = yield* ShortLinksApi.Client;

      yield* shortLinks
        .ChooseDefault({ workspaceId, byDefault: true }, { consistency: "strong" })
        .pipe(Effect.ignore);

      const invites: ReadonlyArray<{
        readonly id: string;
        readonly email: string;
        readonly role: Role;
      }> = [
        { id: "inv_seed_editor_01", email: "jamie.chen@northstudio.test", role: "editor" },
        { id: "inv_seed_viewer_02", email: "priya.patel@northstudio.test", role: "viewer" },
      ];
      for (const inv of invites) {
        const invitationId = InvitationId.make(inv.id);
        yield* access
          .Invite(
            {
              workspaceId,
              invitationId,
              invitee: Invitee.plain(inviteeSubject(invitationId), Email.make(inv.email)),
              role: inv.role,
            },
            { consistency: "strong" },
          )
          .pipe(Effect.ignore);
      }

      const skills: ReadonlyArray<{
        readonly id: string;
        readonly scope: "workspace" | "personal";
        readonly name: string;
        readonly instructions: string;
      }> = [
        {
          id: "skill-seed-launch",
          scope: "workspace",
          name: "Launch Thread Writer",
          instructions:
            "Draft concise 2-to-3 part launch threads with one concrete product benefit per part and zero marketing fluff.",
        },
        {
          id: "skill-seed-changelog",
          scope: "workspace",
          name: "Release Notes Summarizer",
          instructions:
            "Turn engineering release notes into crisp customer-facing updates grouped by workflow impact.",
        },
        {
          id: "skill-seed-reply",
          scope: "personal",
          name: "Community Reply Tone",
          instructions:
            "Reply warmly and directly to community questions in under two sentences with a clear next step.",
        },
      ];
      for (const skill of skills) {
        yield* agent
          .CreateSkill(
            {
              workspaceId,
              userId: person.userId,
              skillId: SkillId.make(skill.id),
              scope: skill.scope,
              name: SkillName.make(skill.name),
              instructions: Instructions.make(skill.instructions),
            },
            { consistency: "strong" },
          )
          .pipe(Effect.ignore);
      }
    }).pipe(Effect.provide(browserClients));

    // Seed synthetic Analytics snapshots (14-day series + tracked post metrics) & Short Links
    const analyticsNow = yield* DateTime.now;
    const dayAgo = (days: number): string =>
      DateTime.formatIsoDateUtc(DateTime.subtract(analyticsNow, { days }));
    const isoAgo = (days: number, hour = 14): string =>
      `${dayAgo(days)}T${String(hour).padStart(2, "0")}:00:00.000Z`;

    const accountSeries = [
      {
        socialAccountId: instagramId,
        platform: "instagram" as const,
        baseFollowers: 4820,
        dailyGrowth: 14,
        baseViews: 1920,
        baseReach: 1380,
        reportExposure: true,
      },
      {
        socialAccountId: linkedinId,
        platform: "linkedin" as const,
        baseFollowers: 3140,
        dailyGrowth: 11,
        baseViews: 1480,
        baseReach: 1120,
        reportExposure: true,
      },
      {
        socialAccountId: youtubeId,
        platform: "youtube" as const,
        baseFollowers: 2290,
        dailyGrowth: 9,
        baseViews: 2640,
        baseReach: 1850,
        reportExposure: true,
      },
      {
        socialAccountId: xId,
        platform: "x" as const,
        baseFollowers: 1950,
        dailyGrowth: 6,
        baseViews: 940,
        baseReach: 690,
        reportExposure: true,
      },
      {
        socialAccountId: mastodonId,
        platform: "mastodon" as const,
        baseFollowers: 1280,
        dailyGrowth: 5,
        baseViews: 610,
        baseReach: 470,
        reportExposure: true,
      },
      {
        socialAccountId: blueskyId,
        platform: "bluesky" as const,
        baseFollowers: 1540,
        dailyGrowth: 7,
        baseViews: 0,
        baseReach: 0,
        reportExposure: false,
      },
    ];

    const wave = [
      0.84, 0.92, 1.05, 1.18, 1.12, 0.78, 0.74, 0.96, 1.08, 1.24, 1.31, 1.15, 0.89, 1.28,
    ];

    const seededAccounts = accountSeries.map((spec) => ({
      socialAccountId: spec.socialAccountId,
      platform: spec.platform,
      days: wave.map((factor, idx) => {
        const offset = wave.length - 1 - idx;
        return {
          day: dayAgo(offset),
          followers: spec.baseFollowers + idx * spec.dailyGrowth,
          following: 180,
          posts: 32 + Math.floor(idx / 3),
          views: spec.reportExposure ? Math.round(spec.baseViews * factor) : null,
          reach: spec.reportExposure ? Math.round(spec.baseReach * factor) : null,
        };
      }),
    }));

    const seededPosts = [
      {
        targetId: "target-post-pub-launch-3",
        postId: "post-pub-launch",
        socialAccountId: linkedinId,
        platform: "linkedin",
        platformPostId: "seed-li-launch-1",
        permalink: "https://linkedin.example/posts/north-studio-spring-release",
        publishedAt: isoAgo(1, 10),
        metrics: {
          likes: 248,
          comments: 34,
          shares: 42,
          quotes: 6,
          impressions: 6420,
          clicks: 318,
          reach: 4890,
          saves: 52,
          views: 6910,
        },
      },
      {
        targetId: "target-post-pub-changelog-2",
        postId: "post-pub-changelog",
        socialAccountId: xId,
        platform: "x",
        platformPostId: "seed-x-changelog-42",
        permalink: "https://x.example/northstudio/status/42001",
        publishedAt: isoAgo(3, 15),
        metrics: {
          likes: 164,
          comments: 19,
          shares: 31,
          quotes: 8,
          impressions: 4180,
          clicks: 204,
          reach: 3120,
          saves: 27,
          views: 4410,
        },
      },
      {
        targetId: "target-post-pub-community-2",
        postId: "post-pub-community",
        socialAccountId: instagramId,
        platform: "instagram",
        platformPostId: "seed-ig-community-1",
        permalink: "https://instagram.example/p/north-community",
        publishedAt: isoAgo(5, 12),
        metrics: {
          likes: 412,
          comments: 47,
          shares: 29,
          quotes: null,
          impressions: 8240,
          clicks: null,
          reach: 6510,
          saves: 118,
          views: 8950,
        },
      },
      {
        targetId: "target-post-pub-recap-2",
        postId: "post-pub-recap",
        socialAccountId: youtubeId,
        platform: "youtube",
        platformPostId: "seed-yt-recap-1",
        permalink: "https://youtube.example/watch?v=northrecap42",
        publishedAt: isoAgo(8, 16),
        metrics: {
          likes: 326,
          comments: 41,
          shares: 37,
          quotes: null,
          impressions: 9680,
          clicks: null,
          reach: 7240,
          saves: 84,
          views: 10420,
        },
      },
      {
        targetId: "target-post-pub-launch-1",
        postId: "post-pub-launch",
        socialAccountId: mastodonId,
        platform: "mastodon",
        platformPostId: "seed-masto-launch-1",
        permalink: "https://mastodon.example/@northstudio/11042",
        publishedAt: isoAgo(10, 11),
        metrics: {
          likes: 138,
          comments: 22,
          shares: 46,
          quotes: null,
          impressions: 2740,
          clicks: null,
          reach: 2110,
          saves: null,
          views: 2890,
        },
      },
      {
        targetId: "target-post-pub-launch-2",
        postId: "post-pub-launch",
        socialAccountId: blueskyId,
        platform: "bluesky",
        platformPostId: "seed-bsky-launch-1",
        permalink: "https://bsky.example/profile/northstudio/post/3l42",
        publishedAt: isoAgo(11, 9),
        metrics: {
          likes: 112,
          comments: 14,
          shares: 28,
          quotes: 5,
          impressions: null,
          clicks: null,
          reach: null,
          saves: null,
          views: null,
        },
      },
    ];

    const analyticsRes = yield* postJson(
      "/test/analytics/seed",
      {},
      {
        workspaceId,
        accounts: seededAccounts,
        posts: seededPosts,
      },
    );
    if (analyticsRes.status !== 204) {
      return yield* ScriptFailed.make({
        message: `POST /test/analytics/seed failed with status ${analyticsRes.status}`,
      });
    }

    const shortLinksRes = yield* postJson(
      "/test/short-links/seed",
      {},
      {
        workspaceId,
        links: [
          {
            code: "Lnch42a",
            socialAccountId: linkedinId,
            postId: "post-pub-launch",
            targetId: "target-post-pub-launch-3",
            part: 0,
            destination: "https://northstudio.example/releases/spring-2026",
            clicksByDay: [
              { day: dayAgo(6), clicks: 12 },
              { day: dayAgo(5), clicks: 24 },
              { day: dayAgo(4), clicks: 19 },
              { day: dayAgo(3), clicks: 31 },
              { day: dayAgo(2), clicks: 27 },
              { day: dayAgo(1), clicks: 38 },
              { day: dayAgo(0), clicks: 22 },
            ],
          },
          {
            code: "Note42b",
            socialAccountId: xId,
            postId: "post-pub-changelog",
            targetId: "target-post-pub-changelog-2",
            part: 0,
            destination: "https://northstudio.example/changelog/42",
            clicksByDay: [
              { day: dayAgo(5), clicks: 18 },
              { day: dayAgo(4), clicks: 29 },
              { day: dayAgo(3), clicks: 21 },
              { day: dayAgo(2), clicks: 15 },
              { day: dayAgo(1), clicks: 19 },
              { day: dayAgo(0), clicks: 14 },
            ],
          },
          {
            code: "DocsApi",
            socialAccountId: mastodonId,
            postId: "post-pub-launch",
            targetId: "target-post-pub-launch-1",
            part: 0,
            destination: "https://northstudio.example/docs/sdk-quickstart",
            clicksByDay: [
              { day: dayAgo(4), clicks: 11 },
              { day: dayAgo(3), clicks: 16 },
              { day: dayAgo(2), clicks: 22 },
              { day: dayAgo(1), clicks: 18 },
              { day: dayAgo(0), clicks: 13 },
            ],
          },
          {
            code: "Demo26c",
            socialAccountId: youtubeId,
            postId: "post-pub-recap",
            targetId: "target-post-pub-recap-2",
            part: 0,
            destination: "https://northstudio.example/demos/architecture-walkthrough",
            clicksByDay: [
              { day: dayAgo(3), clicks: 9 },
              { day: dayAgo(2), clicks: 14 },
              { day: dayAgo(1), clicks: 25 },
              { day: dayAgo(0), clicks: 19 },
            ],
          },
          {
            code: "SdkKit9",
            socialAccountId: instagramId,
            postId: "post-pub-community",
            targetId: "target-post-pub-community-2",
            part: 0,
            destination: "https://northstudio.example/community/queue-templates",
            clicksByDay: [
              { day: dayAgo(2), clicks: 7 },
              { day: dayAgo(1), clicks: 12 },
              { day: dayAgo(0), clicks: 15 },
            ],
          },
        ],
      },
    );
    if (shortLinksRes.status !== 204) {
      return yield* ScriptFailed.make({
        message: `POST /test/short-links/seed failed with status ${shortLinksRes.status}`,
      });
    }

    // Seed blog articles across WordPress, DEV, and Hashnode (published, scheduled, drafts)
    yield* Effect.gen(function* () {
      const blogs = yield* BlogsApi.Client;
      const now = yield* DateTime.now;
      const plusDays = (days: number) => DateTime.add(now, { days });

      const seededArticles = [
        {
          id: "art-north-launch-guide",
          siteId: wordpressId,
          title: "Designing an API-First Social Publishing Pipeline",
          excerpt:
            "How North Studio coordinates long-form blog releases with cross-platform social queues using a single workspace API.",
          tags: ["architecture", "publishing", "api"],
          categories: ["Engineering", "Product"],
          siteStatus: "publish" as const,
          mode: "publish" as const,
          body: {
            type: "doc" as const,
            content: [
              {
                type: "paragraph" as const,
                content: [
                  {
                    type: "text" as const,
                    text: "Shipping product announcements across six social platforms and three developer blogs used to take an entire afternoon of copy-pasting.",
                  },
                ],
              },
              {
                type: "heading" as const,
                attrs: { level: 2 as const },
                content: [{ type: "text" as const, text: "One source of truth for every channel" }],
              },
              {
                type: "paragraph" as const,
                content: [
                  {
                    type: "text" as const,
                    text: "By writing long-form posts in Peal Blogs and scheduling social distribution from the same workspace, every announcement stays synchronized.",
                  },
                ],
              },
            ],
          },
        },
        {
          id: "art-north-mcp-agents",
          siteId: devtoId,
          title: "Connecting AI Agents to Your Publishing Queue Over MCP",
          excerpt:
            "Walkthrough of connecting Claude, Cursor, and Codex to a Peal workspace over Streamable HTTP MCP.",
          tags: ["mcp", "typescript", "automation", "ai"],
          categories: [] as ReadonlyArray<string>,
          siteStatus: "publish" as const,
          mode: "publish" as const,
          body: {
            type: "doc" as const,
            content: [
              {
                type: "paragraph" as const,
                content: [
                  {
                    type: "text" as const,
                    text: "Streamable HTTP MCP lets your coding assistant draft release notes, attach screenshots, and queue announcements without leaving the terminal.",
                  },
                ],
              },
              {
                type: "codeBlock" as const,
                content: [
                  {
                    type: "text" as const,
                    text: "claude mcp add --transport http peal https://app.peal.social/api/mcp",
                  },
                ],
              },
            ],
          },
        },
        {
          id: "art-north-analytics-deep-dive",
          siteId: hashnodeId,
          title: "Measuring Cross-Platform Reach Without Vanity Dashboards",
          excerpt:
            "Why we switched to composable slice-and-segment insights over static social scorecards.",
          tags: ["analytics", "growth", "engineering"],
          categories: [] as ReadonlyArray<string>,
          siteStatus: "publish" as const,
          mode: "schedule" as const,
          scheduleAt: plusDays(3),
          body: {
            type: "doc" as const,
            content: [
              {
                type: "paragraph" as const,
                content: [
                  {
                    type: "text" as const,
                    text: "Static KPI cards hide which platform or format actually drives traffic. Grouping impressions and clicks by platform reveals what compounds.",
                  },
                ],
              },
            ],
          },
        },
        {
          id: "art-north-spring-changelog",
          siteId: wordpressId,
          title: "Spring Release Notes: Faster Media Pipelines & Webhooks",
          excerpt:
            "Overview of our updated video transcoding pipeline, webhook retry backoff, and short-link click breakdowns.",
          tags: ["changelog", "webhooks", "media"],
          categories: ["Changelog"],
          siteStatus: "future" as const,
          mode: "schedule" as const,
          scheduleAt: plusDays(6),
          body: {
            type: "doc" as const,
            content: [
              {
                type: "paragraph" as const,
                content: [
                  {
                    type: "text" as const,
                    text: "This release brings faster asset validation, deterministic webhook signing, and unified workspace navigation.",
                  },
                ],
              },
            ],
          },
        },
        {
          id: "art-north-editorial-draft",
          siteId: wordpressId,
          title: "Building a Calm Editorial Calendar for Small Engineering Teams",
          excerpt:
            "Draft playbook covering weekly release cadences, review checklists, and sustainable developer marketing.",
          tags: ["editorial", "workflow"],
          categories: ["Playbooks"],
          siteStatus: "publish" as const,
          mode: "draft" as const,
          body: {
            type: "doc" as const,
            content: [
              {
                type: "paragraph" as const,
                content: [
                  {
                    type: "text" as const,
                    text: "Great developer marketing feels like helpful documentation rather than hype. Start with one changelog post and two short platform updates per week.",
                  },
                ],
              },
            ],
          },
        },
        {
          id: "art-north-devto-draft",
          siteId: devtoId,
          title: "Zero-Dependency SVG Charts With Type-Safe State Machines",
          excerpt:
            "Notes on rendering crisp stacked bar and line charts directly in SVG with keyboard-accessible hover states.",
          tags: ["svg", "typescript", "frontend"],
          categories: [] as ReadonlyArray<string>,
          siteStatus: "draft" as const,
          mode: "draft" as const,
          body: {
            type: "doc" as const,
            content: [
              {
                type: "paragraph" as const,
                content: [
                  {
                    type: "text" as const,
                    text: "Draft outline covering SVG coordinate geometry, responsive viewBox sizing, and reduced-motion friendly transitions.",
                  },
                ],
              },
            ],
          },
        },
      ];

      for (const spec of seededArticles) {
        const articleId = ArticleId.make(spec.id);
        yield* blogs
          .CreateArticle(
            {
              articleId,
              workspaceId,
              socialAccountId: spec.siteId,
              content: {
                title: spec.title,
                body: spec.body,
                excerpt: spec.excerpt,
                tags: [...spec.tags],
                categories: [...spec.categories],
                coverId: null,
                siteStatus: spec.siteStatus,
              },
            },
            { headers: keyHeaders, consistency: "strong" },
          )
          .pipe(Effect.ignore);

        if (spec.mode === "publish") {
          yield* blogs
            .ScheduleArticle(
              { articleId, when: { _tag: "Now", timeZone: BlogTimeZone.make("UTC") } },
              { headers: keyHeaders, consistency: "strong" },
            )
            .pipe(Effect.ignore);
        } else if (spec.mode === "schedule") {
          yield* blogs
            .ScheduleArticle(
              {
                articleId,
                when: { _tag: "Instant", at: spec.scheduleAt, timeZone: BlogTimeZone.make("UTC") },
              },
              { headers: keyHeaders, consistency: "strong" },
            )
            .pipe(Effect.ignore);
        }
      }
    }).pipe(Effect.provide(domainClients));
  });

const seedSecondaryWorkspace = (person: {
  readonly userId: UserId;
  readonly headers: globalThis.Record<string, string>;
}) =>
  Effect.gen(function* () {
    const workspaceId = WorkspaceId.make("ws-solstice-labs");
    yield* ensureWorkspace(person, workspaceId, "Solstice Labs", "solstice-labs");

    const owner: Owner = {
      userId: person.userId,
      headers: { ...person.headers, "peal-workspace": workspaceId },
    };
    const apiKey = yield* issueKey(baseUrl, owner, "Solstice Bot", [
      "social-accounts:read",
      "social-accounts:connect",
      "post:read",
      "post:create",
      "post:schedule",
      "post:publish",
    ]);
    const keyHeaders: globalThis.Record<string, string> = {
      authorization: `Bearer ${apiKey}`,
      "peal-workspace": workspaceId,
    };

    const mastodonId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "mastodon",
      "solstice-masto-1",
      "@solsticelabs@mastodon.example",
    );
    const blueskyId = yield* connectAccount(
      keyHeaders,
      workspaceId,
      "bluesky",
      "did:plc:solsticelabs01",
      "solsticelabs.bsky.social",
    );

    const clients = PublishingApi.layerClient.pipe(
      Layer.provide(Domain.protocolHttp(`${baseUrl}/rpc/publishing`)),
      Layer.provide(FetchHttpClient.layer),
    );

    yield* Effect.gen(function* () {
      const publishing = yield* PublishingApi.Client;
      const now = yield* DateTime.now;
      yield* publishing
        .SendPost(
          {
            postId: PostId.make("post-solstice-sched-1"),
            workspaceId,
            content: {
              parts: [
                {
                  text: "Solstice Labs Q2 design system preview goes live Thursday at 14:00 UTC.",
                  media: [],
                  delaySeconds: 0,
                },
              ],
            },
            targets: [
              { targetId: PostTargetId.make("target-solstice-1"), socialAccountId: mastodonId },
              { targetId: PostTargetId.make("target-solstice-2"), socialAccountId: blueskyId },
            ],
            when: { _tag: "Instant", at: DateTime.add(now, { days: 3 }), timeZone: utcZone },
            queueId: null,
            allowDuplicate: false,
          },
          { headers: keyHeaders, consistency: "strong" },
        )
        .pipe(Effect.ignore);
      yield* publishing
        .CreatePost(
          {
            postId: PostId.make("post-solstice-draft-1"),
            workspaceId,
            content: {
              parts: [
                {
                  text: "Draft: Recruiting beta testers for our upcoming hardware SDK.",
                  media: [],
                  delaySeconds: 0,
                },
              ],
            },
            targets: [
              { targetId: PostTargetId.make("target-solstice-3"), socialAccountId: blueskyId },
            ],
          },
          { headers: keyHeaders, consistency: "strong" },
        )
        .pipe(Effect.ignore);
    }).pipe(Effect.provide(clients));
  });

Effect.gen(function* () {
  yield* Console.log(`Seeding Peal API at ${baseUrl}...`);
  const person = yield* signUpOrSignIn;
  yield* seedPrimaryWorkspace(person);
  yield* seedSecondaryWorkspace(person);
  yield* Console.log("");
  yield* Console.log("Seed complete!");
  yield* Console.log(`  Email:      ${seedEmail}`);
  yield* Console.log(`  Password:   ${seedPassword}`);
  yield* Console.log("  Workspaces: /north-studio (primary), /solstice-labs (secondary)");
}).pipe(Effect.provide(FetchHttpClient.layer), NodeRuntime.runMain);
