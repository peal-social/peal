import { and, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import {
  type ConversationAnalyticsRecord,
  type InboxActivityEvent,
  InboxAnalyticsStore,
  type MessageTiming,
} from "peal-domain-inbox/Analytics/InboxAnalyticsStore";
import { BroadcastId } from "peal-domain-inbox/Broadcast/Broadcast.id";
import {
  type BroadcastCounts,
  type BroadcastFact,
  type BroadcastRecipientFact,
  BroadcastStore,
} from "peal-domain-inbox/Broadcast/BroadcastStore";
import { ContactId } from "peal-domain-inbox/Contact/Contact.id";
import {
  type ContactChannel,
  type ContactFact,
  ContactStore,
  type CustomFieldDefinition,
  type CustomFieldValue,
  normalizeTags,
  participantKeyOf,
} from "peal-domain-inbox/Contact/ContactStore";
import { CustomFieldId } from "peal-domain-inbox/Contact/CustomField.id";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import type { Platform } from "peal-domain-inbox/Platform";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { randomUuid } from "../../RandomIds.ts";
import {
  broadcastRecipients,
  broadcasts,
  comments,
  contactChannels,
  contactFieldValues,
  contacts,
  conversations,
  customFieldDefinitions,
  mentions,
  messages,
  reviews,
  threads,
} from "../schema.ts";
import {
  dateOf,
  utcOf,
  utcOrNull,
  afterPage,
  pageOf,
  chunked,
  dedupLast,
  pool,
} from "./DrizzleShared.ts";

const customFieldOf = (row: typeof customFieldDefinitions.$inferSelect) =>
  ({
    fieldId: CustomFieldId.make(row.fieldId),
    workspaceId: row.workspaceId,
    name: row.name,
    slug: row.slug,
    type: row.type,
    description: row.description,
    options: row.options,
    createdAt: utcOf(row.createdAt),
    updatedAt: utcOf(row.updatedAt),
  }) as CustomFieldDefinition;

/** The `ContactStore` on `inbox.contacts`, `inbox.contact_channels`, `inbox.custom_field_definitions`, and `inbox.contact_field_values`. */
export const DrizzleContactStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ContactStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);

      const hydrate = Effect.fn(function* (
        contactRows: ReadonlyArray<typeof contacts.$inferSelect>,
      ) {
        if (contactRows.length === 0) return [] as ReadonlyArray<ContactFact>;
        const ids = contactRows.map((row) => row.contactId);
        const [channelRows, fieldRows] = yield* Effect.all(
          [
            run(db.select().from(contactChannels).where(inArray(contactChannels.contactId, ids))),
            run(
              db
                .select()
                .from(contactFieldValues)
                .where(inArray(contactFieldValues.contactId, ids)),
            ),
          ],
          { concurrency: 1 },
        );

        const channelsByContact = new Map<string, Array<ContactChannel>>();
        for (const ch of channelRows) {
          const list = channelsByContact.get(ch.contactId) ?? [];
          list.push({
            platform: ch.platform as ContactChannel["platform"],
            platformUserId: ch.platformUserId,
            socialAccountId: ch.socialAccountId as ContactChannel["socialAccountId"],
            handle: ch.handle,
            displayName: ch.displayName,
            linkedAt: utcOf(ch.linkedAt),
          });
          channelsByContact.set(ch.contactId, list);
        }
        const fieldsByContact = new Map<string, Record<string, CustomFieldValue>>();
        for (const fv of fieldRows) {
          const rec = fieldsByContact.get(fv.contactId) ?? {};
          rec[fv.slug] = fv.value;
          fieldsByContact.set(fv.contactId, rec);
        }
        return contactRows.map((row): ContactFact => ({
          contactId: ContactId.make(row.contactId),
          workspaceId: WorkspaceId.make(row.workspaceId),
          displayName: row.displayName,
          email: row.email,
          phone: row.phone,
          notes: row.notes,
          tags: row.tags,
          isSubscribed: row.isSubscribed,
          channels: channelsByContact.get(row.contactId) ?? [],
          fields: fieldsByContact.get(row.contactId) ?? {},
          lastInteractionAt: utcOrNull(row.lastInteractionAt),
          createdAt: utcOf(row.createdAt),
          updatedAt: utcOf(row.updatedAt),
        }));
      });

      const loadOne = (workspaceId: string, contactId: ContactId) =>
        run(
          db
            .select()
            .from(contacts)
            .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.contactId, contactId))),
        ).pipe(
          Effect.flatMap(hydrate),
          Effect.map((list) => Option.fromUndefinedOr(list[0])),
        );

      return {
        create: (contact) =>
          Effect.gen(function* () {
            const tags = normalizeTags(contact.tags);
            yield* run(
              db.insert(contacts).values({
                contactId: contact.contactId,
                workspaceId: contact.workspaceId,
                displayName: contact.displayName,
                email: contact.email,
                phone: contact.phone,
                notes: contact.notes,
                tags,
                isSubscribed: contact.isSubscribed,
                lastInteractionAt:
                  contact.lastInteractionAt === null ? null : dateOf(contact.lastInteractionAt),
                createdAt: dateOf(contact.createdAt),
                updatedAt: dateOf(contact.updatedAt),
              }),
            );
            const channelBatch = dedupLast(
              contact.channels,
              (ch) => `${ch.platform}\u0000${ch.platformUserId}`,
            ).map((ch) => ({
              workspaceId: contact.workspaceId,
              platform: ch.platform,
              platformUserId: ch.platformUserId,
              contactId: contact.contactId,
              socialAccountId: ch.socialAccountId,
              handle: ch.handle,
              displayName: ch.displayName,
              linkedAt: dateOf(ch.linkedAt),
            }));
            if (channelBatch.length > 0) {
              yield* run(
                db
                  .insert(contactChannels)
                  .values([...channelBatch])
                  .onConflictDoUpdate({
                    target: [
                      contactChannels.workspaceId,
                      contactChannels.platform,
                      contactChannels.platformUserId,
                    ],
                    set: {
                      contactId: sql`excluded.contact_id`,
                      socialAccountId: sql`excluded.social_account_id`,
                      handle: sql`excluded.handle`,
                      displayName: sql`excluded.display_name`,
                      linkedAt: sql`excluded.linked_at`,
                    },
                  }),
              );
            }
            const fieldBatch = Object.entries(contact.fields).map(([slug, value]) => ({
              contactId: contact.contactId,
              slug,
              workspaceId: contact.workspaceId,
              value,
              updatedAt: dateOf(contact.updatedAt),
            }));
            if (fieldBatch.length > 0) {
              yield* run(
                db
                  .insert(contactFieldValues)
                  .values(fieldBatch)
                  .onConflictDoUpdate({
                    target: [contactFieldValues.contactId, contactFieldValues.slug],
                    set: { value: sql`excluded.value`, updatedAt: sql`excluded.updated_at` },
                  }),
              );
            }

            return { ...contact, tags };
          }),
        get: (workspaceId, contactId) => loadOne(workspaceId, contactId),
        getMany: (workspaceId, contactIds) =>
          Effect.gen(function* () {
            const uniqueIds = [...new Set(contactIds)];
            if (uniqueIds.length === 0) return [] as ReadonlyArray<ContactFact>;
            const contactRows = yield* run(
              db
                .select()
                .from(contacts)
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    inArray(contacts.contactId, uniqueIds),
                  ),
                ),
            );
            return yield* hydrate(contactRows);
          }),
        update: (workspaceId, contactId, patch, at) =>
          Effect.gen(function* () {
            const existing = yield* loadOne(workspaceId, contactId);
            if (Option.isNone(existing)) return Option.none();
            yield* run(
              db
                .update(contacts)
                .set({
                  ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
                  ...(patch.email !== undefined ? { email: patch.email } : {}),
                  ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
                  ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
                  ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
                  ...(patch.isSubscribed !== undefined ? { isSubscribed: patch.isSubscribed } : {}),
                  updatedAt: dateOf(at),
                })
                .where(
                  and(eq(contacts.workspaceId, workspaceId), eq(contacts.contactId, contactId)),
                ),
            );
            return yield* loadOne(workspaceId, contactId);
          }),
        delete: (workspaceId, contactId) =>
          Effect.gen(function* () {
            const deleted = yield* run(
              db
                .delete(contacts)
                .where(
                  and(eq(contacts.workspaceId, workspaceId), eq(contacts.contactId, contactId)),
                )
                .returning({ id: contacts.contactId }),
            );
            if (deleted.length === 0) return false;
            yield* Effect.all(
              [
                run(db.delete(contactChannels).where(eq(contactChannels.contactId, contactId))),
                run(
                  db.delete(contactFieldValues).where(eq(contactFieldValues.contactId, contactId)),
                ),
              ],
              { concurrency: 1, discard: true },
            );

            return true;
          }),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const requestedTags = normalizeTags([
              ...(filter.tag === undefined ? [] : [filter.tag]),
              ...(filter.tags ?? []),
            ]);
            const needle = filter.search?.trim();
            const searchPattern =
              needle === undefined || needle === ""
                ? null
                : `%${needle.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
            const sortCol = sql`coalesce(${contacts.lastInteractionAt}, ${contacts.createdAt})`;
            const afterCond = Option.match(page.after, {
              onNone: () => [],
              onSome: (end) => {
                const iso = DateTime.formatIso(DateTime.makeUnsafe(end.at));
                return [
                  sql`(${sortCol} < ${iso}::timestamptz or (${sortCol} = ${iso}::timestamptz and ${contacts.contactId} < ${end.id}))`,
                ];
              },
            });
            const rows = yield* run(
              db
                .select()
                .from(contacts)
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    ...(filter.isSubscribed === undefined
                      ? []
                      : [eq(contacts.isSubscribed, filter.isSubscribed)]),
                    ...(filter.platform === undefined
                      ? []
                      : [
                          sql`exists (select 1 from ${contactChannels} where ${contactChannels.contactId} = ${contacts.contactId} and ${contactChannels.platform} = ${filter.platform})`,
                        ]),
                    ...(requestedTags.length === 0
                      ? []
                      : [
                          sql`${contacts.tags} ?| array[${sql.join(
                            requestedTags.map((t) => sql`${t}`),
                            sql`, `,
                          )}]::text[]`,
                        ]),
                    ...(searchPattern === null
                      ? []
                      : [
                          sql`(coalesce(${contacts.displayName}, '') ilike ${searchPattern} escape '\\' or coalesce(${contacts.email}, '') ilike ${searchPattern} escape '\\' or coalesce(${contacts.phone}, '') ilike ${searchPattern} escape '\\' or ${contacts.tags}::text ilike ${searchPattern} escape '\\' or exists (select 1 from ${contactChannels} where ${contactChannels.contactId} = ${contacts.contactId} and (${contactChannels.handle} ilike ${searchPattern} escape '\\' or coalesce(${contactChannels.displayName}, '') ilike ${searchPattern} escape '\\' or ${contactChannels.platformUserId} ilike ${searchPattern} escape '\\')))`,
                        ]),
                    ...afterCond,
                  ),
                )
                .orderBy(sql`${sortCol} desc`, desc(contacts.contactId))
                .limit(page.take + 1),
            );
            const hydrated = yield* hydrate(rows);

            return pageOf(hydrated, page.take, (row) => ({
              at: row.lastInteractionAt ?? row.createdAt,
              id: row.contactId,
            }));
          }),
        autocomplete: (workspaceId, query, limit) =>
          Effect.gen(function* () {
            const needle = query.trim();
            const searchPattern =
              needle === ""
                ? null
                : `%${needle.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
            const sortCol = sql`coalesce(${contacts.lastInteractionAt}, ${contacts.createdAt})`;
            const rows = yield* run(
              db
                .select()
                .from(contacts)
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    ...(searchPattern === null
                      ? []
                      : [
                          sql`(coalesce(${contacts.displayName}, '') ilike ${searchPattern} escape '\\' or coalesce(${contacts.email}, '') ilike ${searchPattern} escape '\\' or coalesce(${contacts.phone}, '') ilike ${searchPattern} escape '\\' or ${contacts.tags}::text ilike ${searchPattern} escape '\\' or exists (select 1 from ${contactChannels} where ${contactChannels.contactId} = ${contacts.contactId} and (${contactChannels.handle} ilike ${searchPattern} escape '\\' or coalesce(${contactChannels.displayName}, '') ilike ${searchPattern} escape '\\' or ${contactChannels.platformUserId} ilike ${searchPattern} escape '\\')))`,
                        ]),
                  ),
                )
                .orderBy(sql`${sortCol} desc`, desc(contacts.contactId))
                .limit(limit),
            );
            return yield* hydrate(rows);
          }),
        bulk: (workspaceId, contactIds, action, at) =>
          Effect.gen(function* () {
            const uniqueIds = [...new Set(contactIds)];
            if (uniqueIds.length === 0) return { affected: 0 };
            const rows = yield* run(
              db
                .select()
                .from(contacts)
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    inArray(contacts.contactId, uniqueIds),
                  ),
                ),
            );
            if (rows.length === 0) return { affected: 0 };
            const foundIds = rows.map((r) => r.contactId);
            return yield* Match.valueTags(action, {
              AddTags: (a) => {
                const updatedAt = dateOf(at);
                const updates = rows.map((row) => ({
                  contactId: row.contactId,
                  tags: JSON.stringify(normalizeTags([...row.tags, ...a.tags])),
                }));
                return Effect.forEach(
                  chunked(updates),
                  (part) => {
                    const values = sql.join(
                      part.map((u) => sql`(${u.contactId}::text, ${u.tags}::jsonb)`),
                      sql`, `,
                    );
                    return run(
                      db.execute(
                        sql`UPDATE ${contacts} AS c SET tags = v.tags, updated_at = ${updatedAt} FROM (VALUES ${values}) AS v(contact_id, tags) WHERE c.contact_id = v.contact_id`,
                      ),
                    );
                  },
                  { concurrency: 1, discard: true },
                ).pipe(Effect.as({ affected: rows.length }));
              },
              RemoveTags: (a) => {
                const updatedAt = dateOf(at);
                const remove = new Set(normalizeTags(a.tags));
                const updates = rows.map((row) => ({
                  contactId: row.contactId,
                  tags: JSON.stringify(row.tags.filter((t) => !remove.has(t))),
                }));
                return Effect.forEach(
                  chunked(updates),
                  (part) => {
                    const values = sql.join(
                      part.map((u) => sql`(${u.contactId}::text, ${u.tags}::jsonb)`),
                      sql`, `,
                    );
                    return run(
                      db.execute(
                        sql`UPDATE ${contacts} AS c SET tags = v.tags, updated_at = ${updatedAt} FROM (VALUES ${values}) AS v(contact_id, tags) WHERE c.contact_id = v.contact_id`,
                      ),
                    );
                  },
                  { concurrency: 1, discard: true },
                ).pipe(Effect.as({ affected: rows.length }));
              },
              SetSubscribed: (a) =>
                run(
                  db
                    .update(contacts)
                    .set({ isSubscribed: a.isSubscribed, updatedAt: dateOf(at) })
                    .where(inArray(contacts.contactId, foundIds)),
                ).pipe(Effect.as({ affected: foundIds.length })),
              Delete: () =>
                Effect.all(
                  [
                    run(db.delete(contacts).where(inArray(contacts.contactId, foundIds))),
                    run(
                      db
                        .delete(contactChannels)
                        .where(inArray(contactChannels.contactId, foundIds)),
                    ),
                    run(
                      db
                        .delete(contactFieldValues)
                        .where(inArray(contactFieldValues.contactId, foundIds)),
                    ),
                  ],
                  { concurrency: 1, discard: true },
                ).pipe(Effect.as({ affected: foundIds.length })),
            });
          }),
        linkParticipants: ({
          workspaceId,
          socialAccountId,
          platform,
          participants,
          interactedAt,
        }) =>
          Effect.gen(function* () {
            for (const participant of participants) {
              if (participant.platformId.trim() === "") continue;
              const existingCh = yield* run(
                db
                  .select()
                  .from(contactChannels)
                  .where(
                    and(
                      eq(contactChannels.workspaceId, workspaceId),
                      eq(contactChannels.platform, platform),
                      eq(contactChannels.platformUserId, participant.platformId),
                    ),
                  ),
              );
              const foundCh = existingCh[0];
              if (foundCh !== undefined) {
                yield* run(
                  db
                    .update(contactChannels)
                    .set({
                      socialAccountId,
                      handle: participant.handle || foundCh.handle,
                      displayName: participant.displayName ?? foundCh.displayName,
                    })
                    .where(
                      and(
                        eq(contactChannels.workspaceId, workspaceId),
                        eq(contactChannels.platform, platform),
                        eq(contactChannels.platformUserId, participant.platformId),
                      ),
                    ),
                );
                const iso = dateOf(interactedAt).toISOString();
                yield* run(
                  db
                    .update(contacts)
                    .set({
                      displayName: sql`coalesce(${contacts.displayName}, ${participant.displayName ?? (participant.handle || null)})`,
                      lastInteractionAt: sql`greatest(coalesce(${contacts.lastInteractionAt}, ${iso}::timestamptz), ${iso}::timestamptz)`,
                      updatedAt: dateOf(interactedAt),
                    })
                    .where(eq(contacts.contactId, foundCh.contactId)),
                );
              } else {
                const contactId = ContactId.make(`cnt_${yield* randomUuid}`);
                yield* run(
                  db.insert(contacts).values({
                    contactId,
                    workspaceId,
                    displayName: participant.displayName ?? (participant.handle || null),
                    email: null,
                    phone: null,
                    notes: null,
                    tags: [],
                    isSubscribed: true,
                    lastInteractionAt: dateOf(interactedAt),
                    createdAt: dateOf(interactedAt),
                    updatedAt: dateOf(interactedAt),
                  }),
                );
                yield* run(
                  db
                    .insert(contactChannels)
                    .values({
                      workspaceId,
                      platform,
                      platformUserId: participant.platformId,
                      contactId,
                      socialAccountId,
                      handle: participant.handle,
                      displayName: participant.displayName,
                      linkedAt: dateOf(interactedAt),
                    })
                    .onConflictDoNothing(),
                );
              }
            }
          }),
        participantKeysWithTags: (workspaceId, tags) =>
          Effect.gen(function* () {
            const wanted = normalizeTags(tags);
            if (wanted.length === 0) return [];
            const rows = yield* run(
              db
                .select({
                  platform: contactChannels.platform,
                  platformUserId: contactChannels.platformUserId,
                })
                .from(contactChannels)
                .innerJoin(contacts, eq(contacts.contactId, contactChannels.contactId))
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    sql`${contacts.tags} ?| array[${sql.join(
                      wanted.map((t) => sql`${t}`),
                      sql`, `,
                    )}]::text[]`,
                  ),
                ),
            );

            return [
              ...new Set(
                rows.map((r) =>
                  participantKeyOf(r.platform as ContactChannel["platform"], r.platformUserId),
                ),
              ),
            ];
          }),
        setFieldValue: (workspaceId, contactId, slug, value, at) =>
          Effect.gen(function* () {
            const existing = yield* loadOne(workspaceId, contactId);
            if (Option.isNone(existing)) return Option.none();
            yield* run(
              db
                .insert(contactFieldValues)
                .values({
                  contactId,
                  slug,
                  workspaceId,
                  value,
                  updatedAt: dateOf(at),
                })
                .onConflictDoUpdate({
                  target: [contactFieldValues.contactId, contactFieldValues.slug],
                  set: { value, updatedAt: dateOf(at) },
                }),
            );
            yield* run(
              db
                .update(contacts)
                .set({ updatedAt: dateOf(at) })
                .where(eq(contacts.contactId, contactId)),
            );
            return yield* loadOne(workspaceId, contactId);
          }),
        deleteFieldValue: (workspaceId, contactId, slug, at) =>
          Effect.gen(function* () {
            const existing = yield* loadOne(workspaceId, contactId);
            if (Option.isNone(existing)) return Option.none();
            yield* run(
              db
                .delete(contactFieldValues)
                .where(
                  and(
                    eq(contactFieldValues.contactId, contactId),
                    eq(contactFieldValues.slug, slug),
                  ),
                ),
            );
            yield* run(
              db
                .update(contacts)
                .set({ updatedAt: dateOf(at) })
                .where(eq(contacts.contactId, contactId)),
            );
            return yield* loadOne(workspaceId, contactId);
          }),
        listCustomFields: (workspaceId) =>
          run(
            db
              .select()
              .from(customFieldDefinitions)
              .where(eq(customFieldDefinitions.workspaceId, workspaceId))
              .orderBy(customFieldDefinitions.slug),
          ).pipe(Effect.map((rows) => rows.map(customFieldOf))),
        getCustomField: (workspaceId, fieldId) =>
          run(
            db
              .select()
              .from(customFieldDefinitions)
              .where(
                and(
                  eq(customFieldDefinitions.workspaceId, workspaceId),
                  eq(customFieldDefinitions.fieldId, fieldId),
                ),
              ),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), customFieldOf))),
        getCustomFieldBySlug: (workspaceId, slug) =>
          run(
            db
              .select()
              .from(customFieldDefinitions)
              .where(
                and(
                  eq(customFieldDefinitions.workspaceId, workspaceId),
                  eq(customFieldDefinitions.slug, slug),
                ),
              ),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), customFieldOf))),
        createCustomField: (definition) =>
          run(
            db
              .insert(customFieldDefinitions)
              .values({
                fieldId: definition.fieldId,
                workspaceId: definition.workspaceId,
                name: definition.name,
                slug: definition.slug,
                type: definition.type,
                description: definition.description,
                options: [...definition.options],
                createdAt: dateOf(definition.createdAt),
                updatedAt: dateOf(definition.updatedAt),
              })
              .onConflictDoNothing({
                target: [customFieldDefinitions.workspaceId, customFieldDefinitions.slug],
              })
              .returning(),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), customFieldOf))),
        updateCustomField: (workspaceId, fieldId, patch, at) =>
          run(
            db
              .update(customFieldDefinitions)
              .set({
                ...(patch.name !== undefined ? { name: patch.name } : {}),
                ...(patch.description !== undefined ? { description: patch.description } : {}),
                ...(patch.options !== undefined ? { options: [...patch.options] } : {}),
                updatedAt: dateOf(at),
              })
              .where(
                and(
                  eq(customFieldDefinitions.workspaceId, workspaceId),
                  eq(customFieldDefinitions.fieldId, fieldId),
                ),
              )
              .returning(),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), customFieldOf))),
        deleteCustomField: (workspaceId, fieldId) =>
          Effect.gen(function* () {
            const removed = yield* run(
              db
                .delete(customFieldDefinitions)
                .where(
                  and(
                    eq(customFieldDefinitions.workspaceId, workspaceId),
                    eq(customFieldDefinitions.fieldId, fieldId),
                  ),
                )
                .returning({ slug: customFieldDefinitions.slug }),
            );
            const first = removed[0];
            if (first === undefined) return false;
            yield* run(
              db
                .delete(contactFieldValues)
                .where(
                  and(
                    eq(contactFieldValues.workspaceId, workspaceId),
                    eq(contactFieldValues.slug, first.slug),
                  ),
                ),
            );

            return true;
          }),
        forgetSocialAccount: (socialAccountId) =>
          run(
            db.delete(contactChannels).where(eq(contactChannels.socialAccountId, socialAccountId)),
          ).pipe(Effect.asVoid),
        removeWorkspace: (workspaceId) =>
          Effect.all(
            [
              run(
                db
                  .delete(contactFieldValues)
                  .where(eq(contactFieldValues.workspaceId, workspaceId)),
              ),
              run(db.delete(contactChannels).where(eq(contactChannels.workspaceId, workspaceId))),
              run(
                db
                  .delete(customFieldDefinitions)
                  .where(eq(customFieldDefinitions.workspaceId, workspaceId)),
              ),
              run(db.delete(contacts).where(eq(contacts.workspaceId, workspaceId))),
            ],
            { concurrency: 1, discard: true },
          ),
      };
    }),
  );

/** The `BroadcastStore` on `inbox.broadcasts` and `inbox.broadcast_recipients`. */
export const DrizzleBroadcastStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    BroadcastStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);

      const zeroCounts = (): BroadcastCounts => ({
        total: 0,
        pending: 0,
        sending: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
      });

      const countsByBroadcast = Effect.fn(function* (ids: ReadonlyArray<string>) {
        const map = new Map<string, BroadcastCounts>();
        if (ids.length === 0) return map;
        const rows = yield* run(
          db
            .select({
              broadcastId: broadcastRecipients.broadcastId,
              status: broadcastRecipients.status,
              count: sql<number>`count(*)::int`,
            })
            .from(broadcastRecipients)
            .where(inArray(broadcastRecipients.broadcastId, [...ids]))
            .groupBy(broadcastRecipients.broadcastId, broadcastRecipients.status),
        );

        for (const row of rows) {
          const cur = map.get(row.broadcastId) ?? zeroCounts();
          const n = Number(row.count);
          map.set(row.broadcastId, {
            total: cur.total + n,
            pending: cur.pending + (row.status === "pending" ? n : 0),
            sending: cur.sending + (row.status === "sending" ? n : 0),
            sent: cur.sent + (row.status === "sent" ? n : 0),
            failed: cur.failed + (row.status === "failed" ? n : 0),
            skipped: cur.skipped + (row.status === "skipped" ? n : 0),
          });
        }
        return map;
      });

      const hydrateBroadcasts = Effect.fn(function* (
        rows: ReadonlyArray<typeof broadcasts.$inferSelect>,
      ) {
        if (rows.length === 0) return [] as ReadonlyArray<BroadcastFact>;
        const counts = yield* countsByBroadcast(rows.map((r) => r.broadcastId));

        return rows.map((row): BroadcastFact => ({
          broadcastId: BroadcastId.make(row.broadcastId),
          workspaceId: WorkspaceId.make(row.workspaceId),
          socialAccountId: row.socialAccountId as SocialAccountId,
          platform: row.platform as Platform,
          name: row.name,
          text: row.text,
          ...(row.template === null
            ? {}
            : { template: row.template as NonNullable<BroadcastFact["template"]> }),
          tags: row.tags,
          status: row.status as BroadcastFact["status"],
          scheduledAt: utcOrNull(row.scheduledAt),
          startedAt: utcOrNull(row.startedAt),
          completedAt: utcOrNull(row.completedAt),
          counts: counts.get(row.broadcastId) ?? zeroCounts(),
          createdAt: utcOf(row.createdAt),
          updatedAt: utcOf(row.updatedAt),
        }));
      });

      const recipientOf = (
        row: typeof broadcastRecipients.$inferSelect,
      ): BroadcastRecipientFact => ({
        broadcastId: BroadcastId.make(row.broadcastId),
        workspaceId: WorkspaceId.make(row.workspaceId),
        contactId: ContactId.make(row.contactId),
        platformUserId: row.platformUserId,
        status: row.status as BroadcastRecipientFact["status"],
        platformMessageId: row.platformMessageId,
        failureReason: row.failureReason,
        sentAt: utcOrNull(row.sentAt),
        createdAt: utcOf(row.createdAt),
        updatedAt: utcOf(row.updatedAt),
      });

      const loadOne = (workspaceId: WorkspaceId, broadcastId: BroadcastId) =>
        run(
          db
            .select()
            .from(broadcasts)
            .where(
              and(eq(broadcasts.workspaceId, workspaceId), eq(broadcasts.broadcastId, broadcastId)),
            ),
        ).pipe(
          Effect.flatMap(hydrateBroadcasts),
          Effect.map((list) => Option.fromUndefinedOr(list[0])),
        );

      return {
        create: (broadcast) =>
          Effect.gen(function* () {
            const tags = normalizeTags(broadcast.tags);
            yield* run(
              db.insert(broadcasts).values({
                broadcastId: broadcast.broadcastId,
                workspaceId: broadcast.workspaceId,
                socialAccountId: broadcast.socialAccountId,
                platform: broadcast.platform,
                name: broadcast.name,
                text: broadcast.text,
                template: broadcast.template ?? null,
                tags,
                status: broadcast.status,
                scheduledAt: broadcast.scheduledAt === null ? null : dateOf(broadcast.scheduledAt),
                startedAt: broadcast.startedAt === null ? null : dateOf(broadcast.startedAt),
                completedAt: broadcast.completedAt === null ? null : dateOf(broadcast.completedAt),
                createdAt: dateOf(broadcast.createdAt),
                updatedAt: dateOf(broadcast.updatedAt),
              }),
            );

            return { ...broadcast, tags, counts: zeroCounts() };
          }),
        get: (workspaceId, broadcastId) => loadOne(workspaceId, broadcastId),
        update: (workspaceId, broadcastId, patch, at) =>
          Effect.gen(function* () {
            const existing = yield* loadOne(workspaceId, broadcastId);
            if (Option.isNone(existing)) return Option.none();
            yield* run(
              db
                .update(broadcasts)
                .set({
                  ...(patch.name !== undefined ? { name: patch.name } : {}),
                  ...(patch.text !== undefined ? { text: patch.text } : {}),
                  ...(patch.template !== undefined ? { template: patch.template } : {}),
                  ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
                  updatedAt: dateOf(at),
                })
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                  ),
                ),
            );
            return yield* loadOne(workspaceId, broadcastId);
          }),
        delete: (workspaceId, broadcastId) =>
          Effect.gen(function* () {
            const removed = yield* run(
              db
                .delete(broadcasts)
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                  ),
                )
                .returning({ id: broadcasts.broadcastId }),
            );
            if (removed.length === 0) return false;
            yield* run(
              db
                .delete(broadcastRecipients)
                .where(eq(broadcastRecipients.broadcastId, broadcastId)),
            );

            return true;
          }),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(broadcasts)
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    ...(filter.status === undefined ? [] : [eq(broadcasts.status, filter.status)]),
                    ...(filter.socialAccountId === undefined
                      ? []
                      : [eq(broadcasts.socialAccountId, filter.socialAccountId)]),
                    ...(filter.platform === undefined
                      ? []
                      : [eq(broadcasts.platform, filter.platform)]),
                    ...afterPage(broadcasts.createdAt, broadcasts.broadcastId, page.after),
                  ),
                )
                .orderBy(desc(broadcasts.createdAt), desc(broadcasts.broadcastId))
                .limit(page.take + 1),
            );
            const hydrated = yield* hydrateBroadcasts(rows);

            return pageOf(hydrated, page.take, (row) => ({
              at: row.createdAt,
              id: row.broadcastId,
            }));
          }),
        addRecipients: (workspaceId, broadcastId, recipients, at) =>
          Effect.gen(function* () {
            let added = 0;
            const atDate = dateOf(at);
            const uniqueRecipients = dedupLast(recipients, (rec) => rec.contactId);
            for (const part of chunked(uniqueRecipients)) {
              const inserted = yield* run(
                db
                  .insert(broadcastRecipients)
                  .values(
                    part.map((rec) => ({
                      broadcastId,
                      contactId: rec.contactId,
                      workspaceId,
                      platformUserId: rec.platformUserId,
                      status: "pending",
                      platformMessageId: null,
                      failureReason: null,
                      sentAt: null,
                      createdAt: atDate,
                      updatedAt: atDate,
                    })),
                  )
                  .onConflictDoNothing({
                    target: [broadcastRecipients.broadcastId, broadcastRecipients.contactId],
                  })
                  .returning({ id: broadcastRecipients.contactId }),
              );
              added += inserted.length;
            }
            const counts = yield* countsByBroadcast([broadcastId]);

            return { added, total: counts.get(broadcastId)?.total ?? 0 };
          }),
        pageRecipients: (workspaceId, broadcastId, filter, page) =>
          run(
            db
              .select()
              .from(broadcastRecipients)
              .where(
                and(
                  eq(broadcastRecipients.workspaceId, workspaceId),
                  eq(broadcastRecipients.broadcastId, broadcastId),
                  ...(filter.status === undefined
                    ? []
                    : [eq(broadcastRecipients.status, filter.status)]),
                  ...afterPage(
                    broadcastRecipients.createdAt,
                    broadcastRecipients.contactId,
                    page.after,
                  ),
                ),
              )
              .orderBy(desc(broadcastRecipients.createdAt), desc(broadcastRecipients.contactId))
              .limit(page.take + 1),
          ).pipe(
            Effect.map((rows) =>
              pageOf(rows.map(recipientOf), page.take, (row) => ({
                at: row.createdAt,
                id: row.contactId,
              })),
            ),
          ),
        listPendingRecipients: (broadcastId) =>
          run(
            db
              .select()
              .from(broadcastRecipients)
              .where(
                and(
                  eq(broadcastRecipients.broadcastId, broadcastId),
                  eq(broadcastRecipients.status, "pending"),
                ),
              ),
          ).pipe(Effect.map((rows) => rows.map(recipientOf))),
        claimRecipient: (broadcastId, contactId, at) =>
          run(
            db
              .update(broadcastRecipients)
              .set({ status: "sending", updatedAt: dateOf(at) })
              .where(
                and(
                  eq(broadcastRecipients.broadcastId, broadcastId),
                  eq(broadcastRecipients.contactId, contactId),
                  eq(broadcastRecipients.status, "pending"),
                ),
              )
              .returning({ id: broadcastRecipients.contactId }),
          ).pipe(Effect.map((rows) => rows.length > 0)),
        settleRecipient: (broadcastId, contactId, outcome) =>
          run(
            db
              .update(broadcastRecipients)
              .set(
                outcome.status === "sent"
                  ? {
                      status: "sent",
                      platformMessageId: outcome.platformMessageId,
                      failureReason: null,
                      sentAt: dateOf(outcome.at),
                      updatedAt: dateOf(outcome.at),
                    }
                  : {
                      status: outcome.status,
                      failureReason: outcome.reason,
                      updatedAt: dateOf(outcome.at),
                    },
              )
              .where(
                and(
                  eq(broadcastRecipients.broadcastId, broadcastId),
                  eq(broadcastRecipients.contactId, contactId),
                  eq(broadcastRecipients.status, "sending"),
                ),
              ),
          ).pipe(Effect.asVoid),
        failStaleRecipients: (staleBefore, reason, at, broadcastId) =>
          run(
            db
              .update(broadcastRecipients)
              .set({
                status: "failed",
                failureReason: reason,
                updatedAt: dateOf(at),
              })
              .where(
                and(
                  ...(broadcastId === undefined
                    ? []
                    : [eq(broadcastRecipients.broadcastId, broadcastId)]),
                  eq(broadcastRecipients.status, "sending"),
                  lte(broadcastRecipients.updatedAt, dateOf(staleBefore)),
                ),
              )
              .returning({ id: broadcastRecipients.contactId }),
          ).pipe(Effect.map((rows) => rows.length)),
        claimBroadcast: (workspaceId, broadcastId, at) =>
          Effect.gen(function* () {
            const atDate = dateOf(at);
            const updated = yield* run(
              db
                .update(broadcasts)
                .set({
                  status: "sending",
                  startedAt: sql`coalesce(${broadcasts.startedAt}, ${atDate})`,
                  updatedAt: atDate,
                })
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                    inArray(broadcasts.status, ["draft", "scheduled"]),
                  ),
                )
                .returning(),
            );
            const hydrated = yield* hydrateBroadcasts(updated);

            return Option.fromUndefinedOr(hydrated[0]);
          }),
        claimStaleBroadcast: (workspaceId, broadcastId, staleBefore, at) =>
          Effect.gen(function* () {
            const updated = yield* run(
              db
                .update(broadcasts)
                .set({ updatedAt: dateOf(at) })
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                    eq(broadcasts.status, "sending"),
                    lte(broadcasts.updatedAt, dateOf(staleBefore)),
                  ),
                )
                .returning(),
            );
            const hydrated = yield* hydrateBroadcasts(updated);

            return Option.fromUndefinedOr(hydrated[0]);
          }),
        heartbeatSending: (workspaceId, broadcastId, at) =>
          run(
            db
              .update(broadcasts)
              .set({ updatedAt: dateOf(at) })
              .where(
                and(
                  eq(broadcasts.workspaceId, workspaceId),
                  eq(broadcasts.broadcastId, broadcastId),
                  eq(broadcasts.status, "sending"),
                ),
              )
              .returning({ id: broadcasts.broadcastId }),
          ).pipe(Effect.map((rows) => rows.length > 0)),
        setStatus: (workspaceId, broadcastId, status, fields) =>
          Effect.gen(function* () {
            if (fields.expectedStatuses !== undefined && fields.expectedStatuses.length === 0) {
              return Option.none();
            }
            const updated = yield* run(
              db
                .update(broadcasts)
                .set({
                  status,
                  ...(fields.scheduledAt !== undefined
                    ? {
                        scheduledAt:
                          fields.scheduledAt === null ? null : dateOf(fields.scheduledAt),
                      }
                    : {}),
                  ...(fields.startedAt !== undefined
                    ? { startedAt: fields.startedAt === null ? null : dateOf(fields.startedAt) }
                    : {}),
                  ...(fields.completedAt !== undefined
                    ? {
                        completedAt:
                          fields.completedAt === null ? null : dateOf(fields.completedAt),
                      }
                    : {}),
                  updatedAt: dateOf(fields.at),
                })
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                    ...(fields.expectedStatuses === undefined
                      ? []
                      : [inArray(broadcasts.status, [...fields.expectedStatuses])]),
                  ),
                )
                .returning(),
            );
            const hydrated = yield* hydrateBroadcasts(updated);

            return Option.fromUndefinedOr(hydrated[0]);
          }),
        dueScheduled: (before, limit) =>
          run(
            db
              .select()
              .from(broadcasts)
              .where(
                and(
                  eq(broadcasts.status, "scheduled"),
                  lte(broadcasts.scheduledAt, dateOf(before)),
                ),
              )
              .orderBy(broadcasts.scheduledAt)
              .limit(limit),
          ).pipe(Effect.flatMap(hydrateBroadcasts)),
        staleSending: (staleBefore, limit) =>
          run(
            db
              .select()
              .from(broadcasts)
              .where(
                and(
                  eq(broadcasts.status, "sending"),
                  lte(broadcasts.updatedAt, dateOf(staleBefore)),
                ),
              )
              .orderBy(broadcasts.updatedAt)
              .limit(limit),
          ).pipe(Effect.flatMap(hydrateBroadcasts)),
        forgetSocialAccount: (socialAccountId) =>
          Effect.gen(function* () {
            const removed = yield* run(
              db
                .delete(broadcasts)
                .where(eq(broadcasts.socialAccountId, socialAccountId))
                .returning({ id: broadcasts.broadcastId }),
            );
            if (removed.length === 0) return;
            yield* run(
              db.delete(broadcastRecipients).where(
                inArray(
                  broadcastRecipients.broadcastId,
                  removed.map((r) => r.id),
                ),
              ),
            );
          }),
        removeWorkspace: (workspaceId) =>
          Effect.all(
            [
              run(
                db
                  .delete(broadcastRecipients)
                  .where(eq(broadcastRecipients.workspaceId, workspaceId)),
              ),
              run(db.delete(broadcasts).where(eq(broadcasts.workspaceId, workspaceId))),
            ],
            { concurrency: 1, discard: true },
          ),
      };
    }),
  );

/** Read-only inbox performance analytics over Postgres (`inbox.*` tables). */
export const DrizzleInboxAnalyticsStore = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
) =>
  Layer.effect(
    InboxAnalyticsStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      const loadMessagesByConversations = Effect.fn(function* (
        conversationIds: ReadonlyArray<string>,
      ) {
        const grouped = new Map<string, Array<MessageTiming>>();
        if (conversationIds.length === 0) return grouped;
        const rows = yield* run(
          db
            .select({
              conversationId: messages.conversationId,
              fromSocialAccount: messages.fromSocialAccount,
              sentAt: messages.sentAt,
            })
            .from(messages)
            .where(inArray(messages.conversationId, [...conversationIds]))
            .orderBy(messages.sentAt),
        );

        for (const row of rows) {
          let list = grouped.get(row.conversationId);
          if (list === undefined) {
            list = [];
            grouped.set(row.conversationId, list);
          }
          list.push({ fromSocialAccount: row.fromSocialAccount, sentAt: utcOf(row.sentAt) });
        }
        return grouped;
      });

      return {
        events: (workspaceId, filter) =>
          Effect.gen(function* () {
            const fromDate = dateOf(filter.fromUtc);
            const toDate = dateOf(filter.toUtcExclusive);

            const [dmRows, commentRows, reviewRows, mentionRows] = yield* Effect.all(
              [
                run(
                  db
                    .select({
                      socialAccountId: conversations.socialAccountId,
                      platform: conversations.platform,
                      fromSocialAccount: messages.fromSocialAccount,
                      sentAt: messages.sentAt,
                    })
                    .from(messages)
                    .innerJoin(
                      conversations,
                      eq(messages.conversationId, conversations.conversationId),
                    )
                    .where(
                      and(
                        eq(conversations.workspaceId, workspaceId),
                        gte(messages.sentAt, fromDate),
                        lt(messages.sentAt, toDate),
                        filter.socialAccountId === undefined
                          ? undefined
                          : eq(conversations.socialAccountId, filter.socialAccountId),
                        filter.platform === undefined
                          ? undefined
                          : eq(conversations.platform, filter.platform),
                      ),
                    ),
                ),
                run(
                  db
                    .select({
                      socialAccountId: comments.socialAccountId,
                      platform: threads.platform,
                      writtenAt: comments.writtenAt,
                    })
                    .from(comments)
                    .leftJoin(threads, eq(comments.threadId, threads.threadId))
                    .where(
                      and(
                        eq(comments.workspaceId, workspaceId),
                        eq(comments.shown, true),
                        gte(comments.writtenAt, fromDate),
                        lt(comments.writtenAt, toDate),
                        filter.socialAccountId === undefined
                          ? undefined
                          : eq(comments.socialAccountId, filter.socialAccountId),
                        filter.platform === undefined
                          ? undefined
                          : eq(threads.platform, filter.platform),
                      ),
                    ),
                ),
                run(
                  db
                    .select({
                      socialAccountId: reviews.socialAccountId,
                      platform: reviews.platform,
                      updatedAt: reviews.updatedAt,
                    })
                    .from(reviews)
                    .where(
                      and(
                        eq(reviews.workspaceId, workspaceId),
                        gte(reviews.updatedAt, fromDate),
                        lt(reviews.updatedAt, toDate),
                        filter.socialAccountId === undefined
                          ? undefined
                          : eq(reviews.socialAccountId, filter.socialAccountId),
                        filter.platform === undefined
                          ? undefined
                          : eq(reviews.platform, filter.platform),
                      ),
                    ),
                ),
                run(
                  db
                    .select({
                      socialAccountId: mentions.socialAccountId,
                      platform: mentions.platform,
                      mentionedAt: mentions.mentionedAt,
                    })
                    .from(mentions)
                    .where(
                      and(
                        eq(mentions.workspaceId, workspaceId),
                        gte(mentions.mentionedAt, fromDate),
                        lt(mentions.mentionedAt, toDate),
                        filter.socialAccountId === undefined
                          ? undefined
                          : eq(mentions.socialAccountId, filter.socialAccountId),
                        filter.platform === undefined
                          ? undefined
                          : eq(mentions.platform, filter.platform),
                      ),
                    ),
                ),
              ],
              { concurrency: 1 },
            );

            const out: Array<InboxActivityEvent> = [];
            for (const r of dmRows) {
              out.push({
                kind: r.fromSocialAccount ? "dm_outbound" : "dm_inbound",
                socialAccountId: r.socialAccountId as SocialAccountId,
                platform: r.platform as Platform,
                at: utcOf(r.sentAt),
              });
            }
            for (const r of commentRows) {
              const platform = (r.platform ?? "facebook") as Platform;
              if (filter.platform !== undefined && platform !== filter.platform) continue;
              out.push({
                kind: "comment",
                socialAccountId: r.socialAccountId as SocialAccountId,
                platform,
                at: utcOf(r.writtenAt),
              });
            }
            for (const r of reviewRows) {
              out.push({
                kind: "review",
                socialAccountId: r.socialAccountId as SocialAccountId,
                platform: r.platform as Platform,
                at: utcOf(r.updatedAt),
              });
            }
            for (const r of mentionRows) {
              out.push({
                kind: "mention",
                socialAccountId: r.socialAccountId as SocialAccountId,
                platform: r.platform as Platform,
                at: utcOf(r.mentionedAt),
              });
            }
            return out;
          }),

        conversations: (workspaceId, filter) =>
          Effect.gen(function* () {
            const convRows = yield* run(
              db
                .select({
                  conversationId: conversations.conversationId,
                  workspaceId: conversations.workspaceId,
                  socialAccountId: conversations.socialAccountId,
                  platform: conversations.platform,
                  status: conversations.status,
                  lastMessageAt: conversations.lastMessageAt,
                })
                .from(conversations)
                .where(
                  and(
                    eq(conversations.workspaceId, workspaceId),
                    gte(conversations.lastMessageAt, dateOf(filter.fromUtc)),
                    filter.socialAccountId === undefined
                      ? undefined
                      : eq(conversations.socialAccountId, filter.socialAccountId),
                    filter.platform === undefined
                      ? undefined
                      : eq(conversations.platform, filter.platform),
                    filter.status === undefined
                      ? undefined
                      : eq(conversations.status, filter.status),
                  ),
                )
                .orderBy(desc(conversations.lastMessageAt), desc(conversations.conversationId)),
            );
            if (convRows.length === 0) return [] as ReadonlyArray<ConversationAnalyticsRecord>;
            const grouped = yield* loadMessagesByConversations(
              convRows.map((c) => c.conversationId),
            );

            const fromMs = DateTime.toEpochMillis(filter.fromUtc);
            const toMs = DateTime.toEpochMillis(filter.toUtcExclusive);
            const out: Array<ConversationAnalyticsRecord> = [];
            for (const c of convRows) {
              const msgs = grouped.get(c.conversationId) ?? [];
              const lastMs = c.lastMessageAt.getTime();
              const hasActivity =
                (lastMs >= fromMs && lastMs < toMs) ||
                msgs.some((m) => {
                  const t = DateTime.toEpochMillis(m.sentAt);
                  return t >= fromMs && t < toMs;
                });
              if (!hasActivity) continue;
              out.push({
                conversationId: ConversationId.make(c.conversationId),
                workspaceId: WorkspaceId.make(c.workspaceId),
                socialAccountId: c.socialAccountId as SocialAccountId,
                platform: c.platform as Platform,
                status: (c.status === "archived"
                  ? "archived"
                  : "active") as ConversationAnalyticsRecord["status"],
                lastMessageAt: utcOf(c.lastMessageAt),
                messages: msgs,
              });
            }
            return out;
          }),

        conversation: (workspaceId, conversationId) =>
          Effect.gen(function* () {
            const [c] = yield* run(
              db
                .select({
                  conversationId: conversations.conversationId,
                  workspaceId: conversations.workspaceId,
                  socialAccountId: conversations.socialAccountId,
                  platform: conversations.platform,
                  status: conversations.status,
                  lastMessageAt: conversations.lastMessageAt,
                })
                .from(conversations)
                .where(
                  and(
                    eq(conversations.workspaceId, workspaceId),
                    eq(conversations.conversationId, conversationId),
                  ),
                )
                .limit(1),
            );
            if (c === undefined) return Option.none();
            const grouped = yield* loadMessagesByConversations([c.conversationId]);

            return Option.some({
              conversationId: ConversationId.make(c.conversationId),
              workspaceId: WorkspaceId.make(c.workspaceId),
              socialAccountId: c.socialAccountId as SocialAccountId,
              platform: c.platform as Platform,
              status: (c.status === "archived"
                ? "archived"
                : "active") as ConversationAnalyticsRecord["status"],
              lastMessageAt: utcOf(c.lastMessageAt),
              messages: grouped.get(c.conversationId) ?? [],
            });
          }),
      };
    }),
  );

/** Every store of the inbox on Postgres, once the migrations ran (the caller provides `migrate`, as `DrizzleStores` does). */
