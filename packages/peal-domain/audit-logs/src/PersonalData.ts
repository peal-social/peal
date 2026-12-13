import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { DataSubject } from "peal-domain-shared/DataSubject";
import { EntryIndex, EntryRow, parseCursor } from "./EntryIndex.ts";

/**
 * What the audit logs keep of a person, for a copy of their data: the
 * commands they sent in each workspace they are in, and every entry of a
 * workspace they alone belong to (its API keys' too). The staff's log is
 * not part of it: it is kept for the staff's accountability.
 */
export const Section = Schema.Struct({ entries: Schema.Array(EntryRow) });
export type Section = typeof Section.Type;

/** The audit logs' part of a person's copy of their data. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/AuditLogs/PersonalData") {}

const pageSize = 100;

/** Over the model's own index, whichever store backs it: every page of each workspace, newest first. */
export const PersonalDataLive = Layer.effect(
  PersonalData,
  Effect.gen(function* () {
    const index = yield* EntryIndex;

    const ofWorkspace = (subject: DataSubject, workspace: DataSubject["workspaces"][number]) =>
      Effect.gen(function* () {
        const filter = {
          actorId: workspace.alone ? Option.none<string>() : Option.some<string>(subject.userId),
          action: Option.none<string>(),
        };
        const rows: Array<EntryRow> = [];
        let after: string | null = null;
        do {
          const page: Domain.Query.Page<EntryRow> = yield* index.page(
            workspace.workspaceId,
            filter,
            {
              after: after === null ? Option.none() : parseCursor(after),
              take: pageSize,
            },
          );
          rows.push(...page.entries);
          after = page.cursor;
        } while (after !== null);

        return rows;
      });
    return PersonalData.of({
      of: (subject) =>
        Effect.forEach(subject.workspaces, (workspace) => ofWorkspace(subject, workspace), {
          concurrency: 1,
        }).pipe(Effect.map((pages) => ({ entries: pages.flat() }))),
    });
  }),
);
