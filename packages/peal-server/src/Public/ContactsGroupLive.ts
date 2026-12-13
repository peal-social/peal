import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  defaultAutocompleteLimit,
  defaultContactPageSize,
  type ContactChannelSchema,
  type ContactSchema,
  type CustomFieldSchema,
} from "peal-contract/ContactsGroup";
import {
  ContactNotFound,
  CustomFieldNotFound,
  CustomFieldSlugExists,
  Forbidden,
  InvalidCursor,
  InvalidRequest,
  WorkspaceNotFound,
} from "peal-contract/Errors";
import { InboxPlatformSchema } from "peal-contract/platform";
import { PublicApi } from "peal-contract/PublicApi";
import { ContactId } from "peal-domain-inbox/Contact/Contact.id";
import {
  type ContactChannel,
  type ContactFact,
  ContactStore,
  type CustomFieldDefinition,
  type CustomFieldValue,
  normalizeTags,
} from "peal-domain-inbox/Contact/ContactStore";
import { CustomFieldId } from "peal-domain-inbox/Contact/CustomField.id";
import { parseCursor } from "peal-domain-inbox/Page";
import { readInbox, replyInInbox } from "peal-domain-inbox/Permissions";
import { Platform as InboxPlatform } from "peal-domain-inbox/Platform";
import type { Permission } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { randomUuid } from "../RandomIds.ts";
import { callerOf } from "./Domain.ts";

type PublicContact = typeof ContactSchema.Type;
type PublicContactChannel = typeof ContactChannelSchema.Type;
type PublicCustomField = typeof CustomFieldSchema.Type;

const isContractPlatform = Schema.is(InboxPlatformSchema);
const isInboxPlatform = Schema.is(InboxPlatform);

const invalid = (field: string, message: string) =>
  InvalidRequest.make({
    field,
    message,
    issues: [{ path: ["body", field], message }],
  });

const channelOf = (ch: ContactChannel): PublicContactChannel | null =>
  isContractPlatform(ch.platform)
    ? {
        platform: ch.platform,
        platformUserId: ch.platformUserId,
        socialAccountId: ch.socialAccountId,
        handle: ch.handle,
        displayName: ch.displayName,
        linkedAt: ch.linkedAt,
      }
    : null;

const contactOf = (row: ContactFact): PublicContact => ({
  id: row.contactId,
  displayName: row.displayName,
  email: row.email,
  phone: row.phone,
  notes: row.notes,
  tags: [...row.tags],
  isSubscribed: row.isSubscribed,
  channels: row.channels.flatMap((ch) => {
    const mapped = channelOf(ch);
    return mapped === null ? [] : [mapped];
  }),
  fields: { ...row.fields },
  lastInteractionAt: row.lastInteractionAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const customFieldOf = (row: CustomFieldDefinition): PublicCustomField => ({
  id: row.fieldId,
  name: row.name,
  slug: row.slug,
  type: row.type,
  description: row.description,
  options: [...row.options],
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const validateFieldValue = (
  definition: CustomFieldDefinition,
  value: CustomFieldValue,
): Effect.Effect<CustomFieldValue, InvalidRequest> =>
  Match.value(definition.type).pipe(
    Match.when("text", () =>
      Predicate.isString(value)
        ? Effect.succeed(value)
        : Effect.fail(invalid("value", `Custom field "${definition.slug}" requires a string.`)),
    ),
    Match.when("number", () =>
      Predicate.isNumber(value) && Number.isFinite(value)
        ? Effect.succeed(value)
        : Effect.fail(
            invalid("value", `Custom field "${definition.slug}" requires a finite number.`),
          ),
    ),
    Match.when("boolean", () =>
      Predicate.isBoolean(value)
        ? Effect.succeed(value)
        : Effect.fail(invalid("value", `Custom field "${definition.slug}" requires a boolean.`)),
    ),
    Match.when("date", () => {
      if (!Predicate.isString(value) || Number.isNaN(Date.parse(value))) {
        return Effect.fail(
          invalid(
            "value",
            `Custom field "${definition.slug}" requires a valid ISO-8601 date string.`,
          ),
        );
      }
      return Effect.succeed(value);
    }),
    Match.when("select", () => {
      if (!Predicate.isString(value) || !definition.options.includes(value)) {
        return Effect.fail(
          invalid(
            "value",
            `Custom field "${definition.slug}" must be one of: ${definition.options.join(", ")}.`,
          ),
        );
      }
      return Effect.succeed(value);
    }),
    Match.exhaustive,
  );

const requireInboxPermission = Effect.fn(function* (
  requestHeaders: Parameters<typeof callerOf>[0],
  askedWorkspace: string | undefined,
  permission: Permission,
  write: boolean,
) {
  const { actor, workspaceId } = yield* callerOf(requestHeaders, askedWorkspace, { write });
  if (actor._tag !== "Member") {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }
  if (actor.workspaceId !== workspaceId) {
    return yield* WorkspaceNotFound.make({});
  }
  if (
    !actor.permissions.includes(permission) ||
    (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)
  ) {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }

  return { actor, workspaceId };
});

/**
 * The contacts CRM group (`/api/v1/contacts`).
 * Zero PII is written to audit logs, event summaries, or webhook payloads.
 */
export const ContactsGroupLive = HttpApiBuilder.group(PublicApi, "contacts", (handlers) =>
  Effect.gen(function* () {
    const store = yield* ContactStore;

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            readInbox,
            false,
          );
          const after =
            query.cursor === undefined
              ? Option.none()
              : yield* Option.match(parseCursor(query.cursor), {
                  onNone: () => Effect.fail(InvalidCursor.make({})),
                  onSome: (end) => Effect.succeedSome(end),
                });
          const parsedTags = query.tags === undefined ? [] : normalizeTags(query.tags.split(","));
          const page = yield* store.page(
            workspaceId,
            {
              ...(query.search === undefined ? {} : { search: query.search }),
              ...(query.tag === undefined ? {} : { tag: query.tag }),
              ...(parsedTags.length === 0 ? {} : { tags: parsedTags }),
              ...(query.platform !== undefined && isInboxPlatform(query.platform)
                ? { platform: query.platform }
                : {}),
              ...(query.isSubscribed === undefined
                ? {}
                : { isSubscribed: query.isSubscribed === "true" }),
            },
            { after, take: query.limit ?? defaultContactPageSize },
          );

          return {
            items: page.entries.map(contactOf),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const now = yield* DateTime.now;
          const validatedFields: Record<string, CustomFieldValue> = {};
          if (payload.fields !== undefined) {
            const entries = Object.entries(payload.fields);
            if (entries.length === 1) {
              const first = entries[0];
              if (first !== undefined) {
                const [slug, rawValue] = first;
                const def = yield* store.getCustomFieldBySlug(workspaceId, slug);
                if (Option.isNone(def)) {
                  return yield* CustomFieldNotFound.make({ slug });
                }
                validatedFields[slug] = yield* validateFieldValue(def.value, rawValue);
              }
            } else if (entries.length > 1) {
              const defs = yield* store.listCustomFields(workspaceId);
              const bySlug = new Map(defs.map((d) => [d.slug, d]));
              for (const [slug, rawValue] of entries) {
                const def = bySlug.get(slug);
                if (def === undefined) {
                  return yield* CustomFieldNotFound.make({ slug });
                }
                validatedFields[slug] = yield* validateFieldValue(def, rawValue);
              }
            }
          }
          const channels: Array<ContactChannel> = [];
          for (const ch of payload.channels ?? []) {
            channels.push({
              platform: ch.platform,
              platformUserId: ch.platformUserId,
              socialAccountId:
                ch.socialAccountId === undefined || ch.socialAccountId === null
                  ? null
                  : SocialAccountId.make(ch.socialAccountId),
              handle: ch.handle ?? "",
              displayName: ch.displayName ?? null,
              linkedAt: now,
            });
          }
          const created = yield* store.create({
            contactId: ContactId.make(`cnt_${yield* randomUuid}`),
            workspaceId,
            displayName: payload.displayName ?? null,
            email: payload.email ?? null,
            phone: payload.phone ?? null,
            notes: payload.notes ?? null,
            tags: normalizeTags(payload.tags ?? []),
            isSubscribed: payload.isSubscribed ?? true,
            channels,
            fields: validatedFields,
            lastInteractionAt: null,
            createdAt: now,
            updatedAt: now,
          });

          return contactOf(created);
        }),
      )
      .handle(
        "autocomplete",
        Effect.fn(function* ({ headers, query, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            readInbox,
            false,
          );
          const rows = yield* store.autocomplete(
            workspaceId,
            query.q,
            query.limit ?? defaultAutocompleteLimit,
          );

          return { items: rows.map(contactOf) };
        }),
      )
      .handle(
        "bulk",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const now = yield* DateTime.now;
          const ids = payload.contactIds.map((id) => ContactId.make(id));
          return yield* Match.value(payload.action).pipe(
            Match.when("addTags", () => {
              const tags = normalizeTags(payload.tags ?? []);
              if (tags.length === 0) {
                return Effect.fail(invalid("tags", "Provide at least one tag for `addTags`."));
              }
              return store.bulk(workspaceId, ids, { _tag: "AddTags", tags }, now);
            }),
            Match.when("removeTags", () => {
              const tags = normalizeTags(payload.tags ?? []);
              if (tags.length === 0) {
                return Effect.fail(invalid("tags", "Provide at least one tag for `removeTags`."));
              }
              return store.bulk(workspaceId, ids, { _tag: "RemoveTags", tags }, now);
            }),
            Match.when("setSubscribed", () => {
              if (payload.isSubscribed === undefined) {
                return Effect.fail(
                  invalid("isSubscribed", "Provide `isSubscribed` for `setSubscribed`."),
                );
              }
              return store.bulk(
                workspaceId,
                ids,
                { _tag: "SetSubscribed", isSubscribed: payload.isSubscribed },
                now,
              );
            }),
            Match.when("delete", () => store.bulk(workspaceId, ids, { _tag: "Delete" }, now)),
            Match.exhaustive,
          );
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            readInbox,
            false,
          );
          const found = yield* store.get(workspaceId, ContactId.make(params.contactId));
          if (Option.isNone(found)) {
            return yield* ContactNotFound.make({ contactId: params.contactId });
          }

          return contactOf(found.value);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const now = yield* DateTime.now;
          const updated = yield* store.update(
            workspaceId,
            ContactId.make(params.contactId),
            {
              ...(payload.displayName !== undefined ? { displayName: payload.displayName } : {}),
              ...(payload.email !== undefined ? { email: payload.email } : {}),
              ...(payload.phone !== undefined ? { phone: payload.phone } : {}),
              ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
              ...(payload.tags !== undefined ? { tags: payload.tags } : {}),
              ...(payload.isSubscribed !== undefined ? { isSubscribed: payload.isSubscribed } : {}),
            },
            now,
          );
          if (Option.isNone(updated)) {
            return yield* ContactNotFound.make({ contactId: params.contactId });
          }

          return contactOf(updated.value);
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const removed = yield* store.delete(workspaceId, ContactId.make(params.contactId));
          if (!removed) {
            return yield* ContactNotFound.make({ contactId: params.contactId });
          }
        }),
      )
      .handle(
        "channels",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            readInbox,
            false,
          );
          const found = yield* store.get(workspaceId, ContactId.make(params.contactId));
          if (Option.isNone(found)) {
            return yield* ContactNotFound.make({ contactId: params.contactId });
          }

          return {
            contactId: found.value.contactId,
            items: found.value.channels.flatMap((ch) => {
              const mapped = channelOf(ch);
              return mapped === null ? [] : [mapped];
            }),
          };
        }),
      )
      .handle(
        "setField",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const def = yield* store.getCustomFieldBySlug(workspaceId, params.slug);
          if (Option.isNone(def)) {
            return yield* CustomFieldNotFound.make({ slug: params.slug });
          }
          const validated = yield* validateFieldValue(def.value, payload.value);
          const now = yield* DateTime.now;
          const updated = yield* store.setFieldValue(
            workspaceId,
            ContactId.make(params.contactId),
            params.slug,
            validated,
            now,
          );
          if (Option.isNone(updated)) {
            return yield* ContactNotFound.make({ contactId: params.contactId });
          }

          return contactOf(updated.value);
        }),
      )
      .handle(
        "deleteField",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const now = yield* DateTime.now;
          const updated = yield* store.deleteFieldValue(
            workspaceId,
            ContactId.make(params.contactId),
            params.slug,
            now,
          );
          if (Option.isNone(updated)) {
            return yield* ContactNotFound.make({ contactId: params.contactId });
          }

          return contactOf(updated.value);
        }),
      );
  }),
);

/**
 * The workspace custom field definitions group (`/api/v1/custom-fields`).
 */
export const CustomFieldsGroupLive = HttpApiBuilder.group(PublicApi, "customFields", (handlers) =>
  Effect.gen(function* () {
    const store = yield* ContactStore;

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            readInbox,
            false,
          );
          const rows = yield* store.listCustomFields(workspaceId);

          return { items: rows.map(customFieldOf) };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const options = payload.type === "select" ? [...new Set(payload.options ?? [])] : [];
          if (payload.type === "select" && options.length === 0) {
            return yield* invalid(
              "options",
              "Custom fields of type `select` require at least one option.",
            );
          }
          const now = yield* DateTime.now;
          const created = yield* store.createCustomField({
            fieldId: CustomFieldId.make(`fld_${yield* randomUuid}`),
            workspaceId,
            name: payload.name.trim(),
            slug: payload.slug,
            type: payload.type,
            description: payload.description ?? null,
            options,
            createdAt: now,
            updatedAt: now,
          });
          if (Option.isNone(created)) {
            return yield* CustomFieldSlugExists.make({ slug: payload.slug });
          }

          return customFieldOf(created.value);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const fieldId = CustomFieldId.make(params.fieldId);
          const existing = yield* store.getCustomField(workspaceId, fieldId);
          if (Option.isNone(existing)) {
            return yield* CustomFieldNotFound.make({ fieldId: params.fieldId });
          }
          const options = payload.options === undefined ? undefined : [...new Set(payload.options)];
          if (existing.value.type === "select" && options !== undefined && options.length === 0) {
            return yield* invalid(
              "options",
              "Custom fields of type `select` require at least one option.",
            );
          }
          const now = yield* DateTime.now;
          const updated = yield* store.updateCustomField(
            workspaceId,
            fieldId,
            {
              ...(payload.name !== undefined ? { name: payload.name.trim() } : {}),
              ...(payload.description !== undefined ? { description: payload.description } : {}),
              ...(options !== undefined && existing.value.type === "select" ? { options } : {}),
            },
            now,
          );
          if (Option.isNone(updated)) {
            return yield* CustomFieldNotFound.make({ fieldId: params.fieldId });
          }

          return customFieldOf(updated.value);
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const removed = yield* store.deleteCustomField(
            workspaceId,
            CustomFieldId.make(params.fieldId),
          );
          if (!removed) {
            return yield* CustomFieldNotFound.make({ fieldId: params.fieldId });
          }
        }),
      );
  }),
);
