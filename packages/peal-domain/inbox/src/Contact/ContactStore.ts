import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Participant } from "../Conversation/ConversationStore.ts";
import { afterEnd, cursorOf, newestFirst, type PageEnd } from "../Page.ts";
import { Platform } from "../Platform.ts";
import { ContactId } from "./Contact.id.ts";
import { CustomFieldId } from "./CustomField.id.ts";

/** Supported custom field value types in a workspace CRM. */
export const CustomFieldType = Schema.Literals(["text", "number", "boolean", "date", "select"]);
export type CustomFieldType = typeof CustomFieldType.Type;

/** Scalar value stored for one contact custom field. */
export const CustomFieldValue = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);
export type CustomFieldValue = typeof CustomFieldValue.Type;

/** One platform identity linked to a Contact record. */
export const ContactChannel = Schema.Struct({
  platform: Platform,
  platformUserId: Schema.String,
  socialAccountId: Schema.NullOr(SocialAccountId),
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  linkedAt: Schema.DateTimeUtc,
});
export type ContactChannel = typeof ContactChannel.Type;

/** A workspace-defined custom field schema for contacts. */
export const CustomFieldDefinition = Schema.Struct({
  fieldId: CustomFieldId,
  workspaceId: WorkspaceId,
  name: Schema.String,
  slug: Schema.String,
  type: CustomFieldType,
  description: Schema.NullOr(Schema.String),
  options: Schema.Array(Schema.String),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type CustomFieldDefinition = typeof CustomFieldDefinition.Type;

/**
 * A cross-channel CRM contact record kept outside the event log.
 * Never written into audit logs, event summaries, or webhook payloads.
 */
export const ContactFact = Schema.Struct({
  contactId: ContactId,
  workspaceId: WorkspaceId,
  displayName: Schema.NullOr(Schema.String),
  email: Schema.NullOr(Schema.String),
  phone: Schema.NullOr(Schema.String),
  notes: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
  isSubscribed: Schema.Boolean,
  channels: Schema.Array(ContactChannel),
  fields: Schema.Record(Schema.String, CustomFieldValue),
  lastInteractionAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type ContactFact = typeof ContactFact.Type;

/** Filter for listing contacts in a workspace. */
export interface ContactFilter {
  readonly search?: string;
  readonly tag?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly platform?: Platform;
  readonly isSubscribed?: boolean;
}

/** Partial update applied to an existing contact. */
export interface ContactPatch {
  readonly displayName?: string | null;
  readonly email?: string | null;
  readonly phone?: string | null;
  readonly notes?: string | null;
  readonly tags?: ReadonlyArray<string>;
  readonly isSubscribed?: boolean;
}

/** Partial update applied to an existing custom field definition. */
export interface CustomFieldPatch {
  readonly name?: string;
  readonly description?: string | null;
  readonly options?: ReadonlyArray<string>;
}

/** Bulk operation applied to a set of contacts in one workspace. */
export type ContactBulkAction =
  | { readonly _tag: "AddTags"; readonly tags: ReadonlyArray<string> }
  | { readonly _tag: "RemoveTags"; readonly tags: ReadonlyArray<string> }
  | { readonly _tag: "SetSubscribed"; readonly isSubscribed: boolean }
  | { readonly _tag: "Delete" };

/** Normalizes and deduplicates contact tags (trimmed, lowercase, non-empty). */
export const normalizeTags = (tags: ReadonlyArray<string>): ReadonlyArray<string> => {
  const out: Array<string> = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = raw.trim().toLowerCase();
    if (clean === "" || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
};

/** Composite participant lookup key shared with `ConversationStore`. */
export const participantKeyOf = (platform: Platform, platformUserId: string): string =>
  `${platform}:${platformUserId}`;

/**
 * Store of workspace Contacts, cross-channel identities, tags, custom field
 * definitions, and per-contact custom field values. Lives outside the event log
 * and supports full workspace erasure (`removeWorkspace`).
 */
export class ContactStore extends Context.Service<
  ContactStore,
  {
    readonly create: (contact: ContactFact) => Effect.Effect<ContactFact>;
    readonly get: (
      workspaceId: WorkspaceId,
      contactId: ContactId,
    ) => Effect.Effect<Option.Option<ContactFact>>;
    readonly getMany: (
      workspaceId: WorkspaceId,
      contactIds: ReadonlyArray<ContactId>,
    ) => Effect.Effect<ReadonlyArray<ContactFact>>;
    readonly update: (
      workspaceId: WorkspaceId,
      contactId: ContactId,
      patch: ContactPatch,
      at: DateTime.Utc,
    ) => Effect.Effect<Option.Option<ContactFact>>;
    readonly delete: (workspaceId: WorkspaceId, contactId: ContactId) => Effect.Effect<boolean>;
    readonly page: (
      workspaceId: WorkspaceId,
      filter: ContactFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<ContactFact>>;
    readonly autocomplete: (
      workspaceId: WorkspaceId,
      query: string,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<ContactFact>>;
    readonly bulk: (
      workspaceId: WorkspaceId,
      contactIds: ReadonlyArray<ContactId>,
      action: ContactBulkAction,
      at: DateTime.Utc,
    ) => Effect.Effect<{ readonly affected: number }>;
    /**
     * Auto-links conversation participants to Contacts by `(workspaceId, platform, platformUserId)`.
     * Creates new contacts with `isSubscribed: true` on first interaction; never flips an
     * existing contact's explicit opt-out (`isSubscribed: false`) back to `true`.
     */
    readonly linkParticipants: (input: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly platform: Platform;
      readonly participants: ReadonlyArray<Participant>;
      readonly interactedAt: DateTime.Utc;
    }) => Effect.Effect<void>;
    /** Returns `platform:platformUserId` keys for channels of contacts carrying any of `tags`. */
    readonly participantKeysWithTags: (
      workspaceId: WorkspaceId,
      tags: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<string>>;
    readonly setFieldValue: (
      workspaceId: WorkspaceId,
      contactId: ContactId,
      slug: string,
      value: CustomFieldValue,
      at: DateTime.Utc,
    ) => Effect.Effect<Option.Option<ContactFact>>;
    readonly deleteFieldValue: (
      workspaceId: WorkspaceId,
      contactId: ContactId,
      slug: string,
      at: DateTime.Utc,
    ) => Effect.Effect<Option.Option<ContactFact>>;
    readonly listCustomFields: (
      workspaceId: WorkspaceId,
    ) => Effect.Effect<ReadonlyArray<CustomFieldDefinition>>;
    readonly getCustomField: (
      workspaceId: WorkspaceId,
      fieldId: CustomFieldId,
    ) => Effect.Effect<Option.Option<CustomFieldDefinition>>;
    readonly getCustomFieldBySlug: (
      workspaceId: WorkspaceId,
      slug: string,
    ) => Effect.Effect<Option.Option<CustomFieldDefinition>>;
    /** Returns `None` if a custom field with the same slug already exists in the workspace. */
    readonly createCustomField: (
      definition: CustomFieldDefinition,
    ) => Effect.Effect<Option.Option<CustomFieldDefinition>>;
    readonly updateCustomField: (
      workspaceId: WorkspaceId,
      fieldId: CustomFieldId,
      patch: CustomFieldPatch,
      at: DateTime.Utc,
    ) => Effect.Effect<Option.Option<CustomFieldDefinition>>;
    readonly deleteCustomField: (
      workspaceId: WorkspaceId,
      fieldId: CustomFieldId,
    ) => Effect.Effect<boolean>;
    readonly forgetSocialAccount: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Inbox/ContactStore") {}

const sortAtOf = (contact: ContactFact): DateTime.Utc =>
  contact.lastInteractionAt ?? contact.createdAt;

const matchesSearch = (contact: ContactFact, needle: string): boolean => {
  const q = needle.trim().toLowerCase();
  if (q === "") return true;
  if ((contact.displayName ?? "").toLowerCase().includes(q)) return true;
  if ((contact.email ?? "").toLowerCase().includes(q)) return true;
  if ((contact.phone ?? "").toLowerCase().includes(q)) return true;
  if (contact.tags.some((t) => t.toLowerCase().includes(q))) return true;
  return contact.channels.some(
    (ch) =>
      ch.handle.toLowerCase().includes(q) ||
      (ch.displayName ?? "").toLowerCase().includes(q) ||
      ch.platformUserId.toLowerCase().includes(q),
  );
};

/** In-memory ContactStore for stories and tests. */
export const memoryContactStore = (
  state: {
    readonly contacts: Map<string, ContactFact>;
    readonly customFields: Map<string, CustomFieldDefinition>;
  } = { contacts: new Map(), customFields: new Map() },
) => {
  const calls: Array<string> = [];
  const layer = Layer.succeed(ContactStore, {
    create: (contact) =>
      Effect.sync(() => {
        const normalized: ContactFact = { ...contact, tags: normalizeTags(contact.tags) };
        state.contacts.set(normalized.contactId, normalized);
        return normalized;
      }),
    get: (workspaceId, contactId) =>
      Effect.sync(() => {
        const found = state.contacts.get(contactId);
        return found !== undefined && found.workspaceId === workspaceId
          ? Option.some(found)
          : Option.none();
      }),
    getMany: (workspaceId, contactIds) =>
      Effect.sync(() => {
        const out: Array<ContactFact> = [];
        const seen = new Set<string>();
        for (const id of contactIds) {
          if (seen.has(id)) continue;
          seen.add(id);
          const found = state.contacts.get(id);
          if (found !== undefined && found.workspaceId === workspaceId) out.push(found);
        }
        return out;
      }),
    update: (workspaceId, contactId, patch, at) =>
      Effect.sync(() => {
        const found = state.contacts.get(contactId);
        if (found === undefined || found.workspaceId !== workspaceId) return Option.none();
        const updated: ContactFact = {
          ...found,
          ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
          ...(patch.email !== undefined ? { email: patch.email } : {}),
          ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
          ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
          ...(patch.isSubscribed !== undefined ? { isSubscribed: patch.isSubscribed } : {}),
          updatedAt: at,
        };
        state.contacts.set(contactId, updated);
        return Option.some(updated);
      }),
    delete: (workspaceId, contactId) =>
      Effect.sync(() => {
        const found = state.contacts.get(contactId);
        if (found === undefined || found.workspaceId !== workspaceId) return false;
        state.contacts.delete(contactId);
        return true;
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const requestedTags = normalizeTags([
          ...(filter.tag === undefined ? [] : [filter.tag]),
          ...(filter.tags ?? []),
        ]);
        const all = state.contacts
          .values()
          .filter((row) => {
            if (row.workspaceId !== workspaceId) return false;
            if (filter.isSubscribed !== undefined && row.isSubscribed !== filter.isSubscribed)
              return false;
            if (
              filter.platform !== undefined &&
              !row.channels.some((ch) => ch.platform === filter.platform)
            )
              return false;
            if (requestedTags.length > 0 && !requestedTags.some((t) => row.tags.includes(t)))
              return false;
            if (filter.search !== undefined && !matchesSearch(row, filter.search)) return false;
            return true;
          })
          .map((row) => ({ at: sortAtOf(row), id: row.contactId, row }))
          .toArray()
          .sort(newestFirst)
          .filter((entry) =>
            Option.match(page.after, {
              onNone: () => true,
              onSome: (end) => afterEnd(end)(entry),
            }),
          );
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries: entries.map((e) => e.row),
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    autocomplete: (workspaceId, query, limit) =>
      Effect.sync(() =>
        state.contacts
          .values()
          .filter((row) => row.workspaceId === workspaceId && matchesSearch(row, query))
          .map((row) => ({ at: sortAtOf(row), id: row.contactId, row }))
          .toArray()
          .sort(newestFirst)
          .slice(0, limit)
          .map((e) => e.row),
      ),
    bulk: (workspaceId, contactIds, action, at) =>
      Effect.sync(() => {
        let affected = 0;
        for (const id of new Set(contactIds)) {
          const found = state.contacts.get(id);
          if (found === undefined || found.workspaceId !== workspaceId) continue;
          affected += 1;
          switch (action._tag) {
            case "AddTags": {
              const tags = normalizeTags([...found.tags, ...action.tags]);
              state.contacts.set(id, { ...found, tags, updatedAt: at });
              break;
            }
            case "RemoveTags": {
              const remove = new Set(normalizeTags(action.tags));
              const tags = found.tags.filter((t) => !remove.has(t));
              state.contacts.set(id, { ...found, tags, updatedAt: at });
              break;
            }
            case "SetSubscribed": {
              state.contacts.set(id, {
                ...found,
                isSubscribed: action.isSubscribed,
                updatedAt: at,
              });
              break;
            }
            case "Delete": {
              state.contacts.delete(id);
              break;
            }
          }
        }
        return { affected };
      }),
    linkParticipants: ({ workspaceId, socialAccountId, platform, participants, interactedAt }) =>
      Effect.sync(() => {
        for (const participant of participants) {
          if (participant.platformId.trim() === "") continue;
          let matched: ContactFact | undefined;
          for (const existing of state.contacts.values()) {
            if (existing.workspaceId !== workspaceId) continue;
            if (
              existing.channels.some(
                (ch) => ch.platform === platform && ch.platformUserId === participant.platformId,
              )
            ) {
              matched = existing;
              break;
            }
          }
          if (matched !== undefined) {
            const nextLast =
              matched.lastInteractionAt === null ||
              DateTime.toEpochMillis(interactedAt) >
                DateTime.toEpochMillis(matched.lastInteractionAt)
                ? interactedAt
                : matched.lastInteractionAt;
            const channels = matched.channels.map((ch) =>
              ch.platform === platform && ch.platformUserId === participant.platformId
                ? {
                    ...ch,
                    socialAccountId,
                    handle: participant.handle || ch.handle,
                    displayName: participant.displayName ?? ch.displayName,
                  }
                : ch,
            );
            state.contacts.set(matched.contactId, {
              ...matched,
              displayName:
                matched.displayName ?? participant.displayName ?? (participant.handle || null),
              channels,
              lastInteractionAt: nextLast,
              updatedAt: interactedAt,
            });
          } else {
            const contactId = ContactId.make(`cnt_${SecureRandom.uuidV4Unsafe()}`);
            state.contacts.set(contactId, {
              contactId,
              workspaceId,
              displayName: participant.displayName ?? (participant.handle || null),
              email: null,
              phone: null,
              notes: null,
              tags: [],
              isSubscribed: true,
              channels: [
                {
                  platform,
                  platformUserId: participant.platformId,
                  socialAccountId,
                  handle: participant.handle,
                  displayName: participant.displayName,
                  linkedAt: interactedAt,
                },
              ],
              fields: {},
              lastInteractionAt: interactedAt,
              createdAt: interactedAt,
              updatedAt: interactedAt,
            });
          }
        }
      }),
    participantKeysWithTags: (workspaceId, tags) =>
      Effect.sync(() => {
        const wanted = normalizeTags(tags);
        if (wanted.length === 0) return [];
        const keys = new Set<string>();
        for (const contact of state.contacts.values()) {
          if (contact.workspaceId !== workspaceId) continue;
          if (!wanted.some((t) => contact.tags.includes(t))) continue;
          for (const ch of contact.channels) {
            keys.add(participantKeyOf(ch.platform, ch.platformUserId));
          }
        }
        return [...keys];
      }),
    setFieldValue: (workspaceId, contactId, slug, value, at) =>
      Effect.sync(() => {
        const found = state.contacts.get(contactId);
        if (found === undefined || found.workspaceId !== workspaceId) return Option.none();
        const updated: ContactFact = {
          ...found,
          fields: { ...found.fields, [slug]: value },
          updatedAt: at,
        };
        state.contacts.set(contactId, updated);
        return Option.some(updated);
      }),
    deleteFieldValue: (workspaceId, contactId, slug, at) =>
      Effect.sync(() => {
        const found = state.contacts.get(contactId);
        if (found === undefined || found.workspaceId !== workspaceId) return Option.none();
        const { [slug]: _removed, ...rest } = found.fields;
        const updated: ContactFact = {
          ...found,
          fields: rest,
          updatedAt: at,
        };
        state.contacts.set(contactId, updated);
        return Option.some(updated);
      }),
    listCustomFields: (workspaceId) =>
      Effect.sync(() =>
        [...state.customFields.values()]
          .filter((f) => f.workspaceId === workspaceId)
          .sort((a, b) => a.slug.localeCompare(b.slug)),
      ),
    getCustomField: (workspaceId, fieldId) =>
      Effect.sync(() => {
        const found = state.customFields.get(fieldId);
        return found !== undefined && found.workspaceId === workspaceId
          ? Option.some(found)
          : Option.none();
      }),
    getCustomFieldBySlug: (workspaceId, slug) =>
      Effect.sync(() => {
        for (const def of state.customFields.values()) {
          if (def.workspaceId === workspaceId && def.slug === slug) return Option.some(def);
        }
        return Option.none();
      }),
    createCustomField: (definition) =>
      Effect.sync(() => {
        for (const existing of state.customFields.values()) {
          if (
            existing.workspaceId === definition.workspaceId &&
            existing.slug === definition.slug
          ) {
            return Option.none();
          }
        }
        state.customFields.set(definition.fieldId, definition);
        return Option.some(definition);
      }),
    updateCustomField: (workspaceId, fieldId, patch, at) =>
      Effect.sync(() => {
        const found = state.customFields.get(fieldId);
        if (found === undefined || found.workspaceId !== workspaceId) return Option.none();
        const updated: CustomFieldDefinition = {
          ...found,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
          ...(patch.options !== undefined ? { options: [...patch.options] } : {}),
          updatedAt: at,
        };
        state.customFields.set(fieldId, updated);
        return Option.some(updated);
      }),
    deleteCustomField: (workspaceId, fieldId) =>
      Effect.sync(() => {
        const found = state.customFields.get(fieldId);
        if (found === undefined || found.workspaceId !== workspaceId) return false;
        state.customFields.delete(fieldId);
        for (const [cid, contact] of state.contacts) {
          if (contact.workspaceId !== workspaceId || !(found.slug in contact.fields)) continue;
          const { [found.slug]: _removed, ...rest } = contact.fields;
          state.contacts.set(cid, { ...contact, fields: rest });
        }
        return true;
      }),
    forgetSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        calls.push(`forgetSocialAccount:${socialAccountId}`);
        for (const [cid, contact] of state.contacts) {
          if (!contact.channels.some((ch) => ch.socialAccountId === socialAccountId)) continue;
          state.contacts.set(cid, {
            ...contact,
            channels: contact.channels.filter((ch) => ch.socialAccountId !== socialAccountId),
          });
        }
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        calls.push(`removeWorkspace:${workspaceId}`);
        for (const [cid, contact] of state.contacts) {
          if (contact.workspaceId === workspaceId) state.contacts.delete(cid);
        }
        for (const [fid, field] of state.customFields) {
          if (field.workspaceId === workspaceId) state.customFields.delete(fid);
        }
      }),
  });
  return { layer, state, calls };
};
