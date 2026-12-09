// Collector for webhook event types combining `peal-contract/WebhooksGroup`,
// `peal-domain/shared/src/WebhookEvents.ts` (the event catalogue),
// `peal-domain/webhooks/src/Event/Samples.ts`, and live server emitters.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { webhookEventTypes } from "peal-contract/WebhooksGroup";

import { packagesRoot, readPackageFile } from "./cli-utils.ts";

export interface WebhookEventRecord {
  readonly type: string;
  readonly group: string;
  readonly description: string;
  readonly emitted: boolean;
  readonly hasSample: boolean;
  readonly fields: readonly string[];
}

const boostChanges = new Set([
  "started",
  "paused",
  "resumed",
  "stopped",
  "ended",
  "failed",
  "unconfirmed",
]);

const emitterFiles = [
  "Ads/Announcements.ts",
  "Analytics/Announcements.ts",
  "Blogs/Announcements.ts",
  "Inbox/Announcements.ts",
  "Inbox/Sweeps.ts",
  "Media/Announcements.ts",
  "Publishing/Announcements.ts",
  "Publishing/Reactions.ts",
  "Public/AdsLeadsGroupLive.ts",
  "SocialAccounts/Announcements.ts",
  "Automations/PortsLive.ts",
];

const eventLiteralPattern =
  /"(?<event>(?:post|social_account|media|comment|review|mention|message|boost|article|analytics|lead|workflow\.run)\.[a-z_]+)"/gu;

const addBoostChangesIfDynamic = (
  rel: string,
  source: string,
  emitted: Set<string>
): void => {
  if (
    rel !== "Ads/Announcements.ts" ||
    !source.includes("boost.ended") ||
    !source.includes("fact.change")
  ) {
    return;
  }

  for (const change of boostChanges) {
    emitted.add(`boost.${change}`);
  }
};

const scanEmitterFile = (
  serverSrc: string,
  rel: string,
  emitted: Set<string>
): void => {
  const full = path.join(serverSrc, rel);

  if (!existsSync(full)) {
    return;
  }

  const source = readFileSync(full, "utf-8");

  for (const match of source.matchAll(eventLiteralPattern)) {
    const eventName = match.groups?.["event"];

    if (eventName !== undefined) {
      emitted.add(eventName);
    }
  }

  addBoostChangesIfDynamic(rel, source, emitted);
};

const scanServerEmitters = (): ReadonlySet<string> => {
  const emitted = new Set<string>(["webhook.test"]);
  const serverSrc = path.join(packagesRoot, "peal-server", "src");

  for (const rel of emitterFiles) {
    scanEmitterFile(serverSrc, rel, emitted);
  }

  return emitted;
};

const extractSharedFieldLists = (
  catalogueSource: string
): ReadonlyMap<string, readonly string[]> => {
  const targetFields = ["socialAccountId", "platform", "targetId"];

  const shared = new Map<string, readonly string[]>([
    ["Target.fields", targetFields],
    ["onSocialAccount", ["postId", ...targetFields, "parts", "round"]],
    ["socialAccount", ["socialAccountId", "platform"]],
    ["comment", ["postId", "socialAccountId", "commentId", "threadId"]],
    ["review", ["socialAccountId", "reviewId", "threadId"]],
    [
      "mention",
      ["socialAccountId", "platform", "mentionId", "mediaId", "commentId"],
    ],
    ["conversation", ["socialAccountId", "conversationId", "messageId"]],
    ["article", ["articleId", "socialAccountId", "platform"]],
    [
      "Boost",
      [
        "postId",
        "boostId",
        "adAccountId",
        "budget",
        "committed",
        "currency",
        "endsAt",
        "reason",
        "state",
      ],
    ],
  ]);

  if (!catalogueSource.includes("const Boost")) {
    shared.delete("Boost");
  }

  return shared;
};

const extractSpreadFields = (
  bodyArg: string,
  shared: ReadonlyMap<string, readonly string[]>
): readonly string[] =>
  [...bodyArg.matchAll(/\.\.\.(?<ref>[a-zA-Z0-9_.]+)/gu)].flatMap((spread) => {
    const ref = spread.groups?.["ref"];

    return ref === undefined ? [] : (shared.get(ref) ?? []);
  });

const extractPropFields = (bodyArg: string): readonly string[] =>
  [
    ...bodyArg.matchAll(/(?:^|[{,\n])\s*(?<name>[a-zA-Z][a-zA-Z0-9_]*)\s*:/gu),
  ].flatMap((prop) => {
    const propName = prop.groups?.["name"];

    return propName === undefined ? [] : [propName];
  });

const resolveBodyFields = (
  bodyArg: string,
  shared: ReadonlyMap<string, readonly string[]>
): readonly string[] => {
  const directShared = shared.get(bodyArg);

  if (directShared !== undefined) {
    return directShared;
  }

  return [
    ...new Set([
      ...extractSpreadFields(bodyArg, shared),
      ...extractPropFields(bodyArg),
    ]),
  ];
};

const addBoostEventFields = (
  catalogueSource: string,
  shared: ReadonlyMap<string, readonly string[]>,
  fieldsByType: Map<string, readonly string[]>
): void => {
  const boostFields = shared.get("Boost") ?? [];

  for (const match of catalogueSource.matchAll(
    /boost\("(?<type>boost\.[a-z_]+)"\)/gu
  )) {
    const eventType = match.groups?.["type"];

    if (eventType !== undefined) {
      fieldsByType.set(eventType, boostFields);
    }
  }
};

const extractEventFields = (
  catalogueSource: string
): ReadonlyMap<string, readonly string[]> => {
  const shared = extractSharedFieldLists(catalogueSource);
  const fieldsByType = new Map<string, readonly string[]>();

  addBoostEventFields(catalogueSource, shared, fieldsByType);

  for (const match of catalogueSource.matchAll(
    /event\(\s*"(?<type>[a-z_.]+)"\s*,\s*(?<bodyArg>\{[\s\S]*?\}|[a-zA-Z0-9_]+)\s*\)/gu
  )) {
    const eventType = match.groups?.["type"];
    const bodyArg = match.groups?.["bodyArg"]?.trim();

    if (eventType !== undefined && bodyArg !== undefined) {
      fieldsByType.set(eventType, resolveBodyFields(bodyArg, shared));
    }
  }

  return fieldsByType;
};

const extractSampledTypes = (samplesSource: string): ReadonlySet<string> =>
  new Set(
    [
      ...samplesSource.matchAll(
        /"(?<type>(?:post|social_account|media|comment|review|mention|message|boost|article|analytics|lead|workflow\.run)\.[a-z_]+)"\s*:/gu
      ),
    ].flatMap((match) =>
      match.groups?.["type"] === undefined ? [] : [match.groups["type"]]
    )
  );

export const collectWebhookEvents = (): readonly WebhookEventRecord[] => {
  const catalogueSource = readPackageFile(
    "peal-domain/shared/src/WebhookEvents.ts"
  );

  const samplesSource = readPackageFile(
    "peal-domain/webhooks/src/Event/Samples.ts"
  );

  const emitted = scanServerEmitters();
  const fieldsByType = extractEventFields(catalogueSource);
  const sampled = extractSampledTypes(samplesSource);

  const records: WebhookEventRecord[] = webhookEventTypes.map(
    ({ description, type }) => ({
      description: description.replace(/\s*Not sent yet\.$/u, ""),
      emitted: emitted.has(type),
      fields: fieldsByType.get(type) ?? [],
      group: type.split(".")[0] ?? "other",
      hasSample: sampled.has(type),
      type,
    })
  );

  records.push({
    description:
      "Synthetic test event sent when a member requests a test delivery on an endpoint.",
    emitted: true,
    fields: fieldsByType.get("webhook.test") ?? ["endpointId"],
    group: "webhook",
    hasSample: true,
    type: "webhook.test",
  });

  return records;
};
