import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Contact metadata exposed to automation conditions, templates, and CRM actions. */
export interface ContactRecord {
  readonly contactId: string;
  readonly tags: ReadonlyArray<string>;
  readonly fields: Readonly<Record<string, string | number | boolean | null>>;
  readonly socialAccountId: string | null;
  readonly conversationId: string | null;
  readonly platform: string | null;
  readonly lastInboundAt: string | null;
}

/**
 * Contacts port: clean seam for Wave 3 Inbox Contacts CRM (tags, custom fields,
 * conversation window metadata) while keeping `peal-domain-automations` isolated.
 */
export class Contacts extends Context.Service<
  Contacts,
  {
    readonly getContact: (
      workspaceId: WorkspaceId,
      contactId: string,
    ) => Effect.Effect<ContactRecord | null>;
    readonly addTag: (
      workspaceId: WorkspaceId,
      contactId: string,
      tag: string,
    ) => Effect.Effect<void>;
    readonly removeTag: (
      workspaceId: WorkspaceId,
      contactId: string,
      tag: string,
    ) => Effect.Effect<void>;
    readonly setField: (
      workspaceId: WorkspaceId,
      contactId: string,
      field: string,
      value: string | number | boolean | null,
    ) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Automations/Contacts") {}

/** In-memory Contacts port for stories and unit tests. */
export const MemoryContacts = Layer.sync(Contacts, () => {
  const rows = new Map<string, ContactRecord>();
  const key = (workspaceId: WorkspaceId, contactId: string) => `${workspaceId}:${contactId}`;
  return Contacts.of({
    getContact: (workspaceId, contactId) =>
      Effect.sync(() => rows.get(key(workspaceId, contactId)) ?? null),
    addTag: (workspaceId, contactId, tag) =>
      Effect.sync(() => {
        const k = key(workspaceId, contactId);
        const existing = rows.get(k) ?? {
          contactId,
          tags: [],
          fields: {},
          socialAccountId: null,
          conversationId: null,
          platform: null,
          lastInboundAt: null,
        };
        if (!existing.tags.includes(tag)) {
          rows.set(k, { ...existing, tags: [...existing.tags, tag] });
        }
      }),
    removeTag: (workspaceId, contactId, tag) =>
      Effect.sync(() => {
        const k = key(workspaceId, contactId);
        const existing = rows.get(k);
        if (existing !== undefined) {
          rows.set(k, { ...existing, tags: existing.tags.filter((t) => t !== tag) });
        }
      }),
    setField: (workspaceId, contactId, field, value) =>
      Effect.sync(() => {
        const k = key(workspaceId, contactId);
        const existing = rows.get(k) ?? {
          contactId,
          tags: [],
          fields: {},
          socialAccountId: null,
          conversationId: null,
          platform: null,
          lastInboundAt: null,
        };
        rows.set(k, { ...existing, fields: { ...existing.fields, [field]: value } });
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        const prefix = `${workspaceId}:`;
        for (const k of rows.keys()) {
          if (k.startsWith(prefix)) rows.delete(k);
        }
      }),
  });
});
