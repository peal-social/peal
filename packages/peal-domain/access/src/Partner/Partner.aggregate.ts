import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { memberWith, staffOnly } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { managePartner } from "../Grants.ts";
import { CustomerAdded } from "./AddCustomer.command.ts";
import { ClosePartner, PartnerClosed, PartnerOwnsWorkspaces } from "./ClosePartner.command.ts";
import { accentOf, connectOriginOf, logoOf, originsOf, type Problem } from "./Details.ts";
import { GrantPartner } from "./GrantPartner.command.ts";
import {
  CustomerNotFound,
  CustomerOffboarded,
  OffboardCustomer,
} from "./OffboardCustomer.command.ts";
import {
  AlreadyPartner,
  OpenPartner,
  PartnerAccountsClosed,
  PartnerOpened,
} from "./OpenPartner.command.ts";
import { PartnerDetailsInvalid } from "./PartnerDetailsInvalid.rejection.ts";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";
import { PartnerTerms } from "./PartnerTerms.context.ts";
import { PartnerChanged, UpdatePartner } from "./UpdatePartner.command.ts";

const Open = Schema.TaggedStruct("Open", {
  generation: Schema.Int,
  name: Schema.String,
  logoUrl: Schema.NullOr(Schema.String),
  accentColor: Schema.NullOr(Schema.String),
  returnOrigins: Schema.Array(Schema.String),
  connectOrigin: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  /** The workspaces it owns, each with the partner's own id for it. */
  customers: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
});
type Open = typeof Open.Type;

export const PartnerState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Open,
  Schema.TaggedStruct("Closed", { generation: Schema.Int }),
]);
export type PartnerState = typeof PartnerState.Type;

const generationOf = (s: PartnerState): number => (s._tag === "Absent" ? 0 : s.generation);

const opened = (s: PartnerState) =>
  s._tag === "Open" ? Effect.succeed(s) : Effect.fail(PartnerNotFound.make());

const whileOpen = (s: PartnerState, f: (open: Open) => Open): PartnerState =>
  s._tag === "Open" ? f(s) : s;

/** A value checked as `Details` keeps it, or PartnerDetailsInvalid. */
const checked = <A>(result: Result.Result<A, Problem>) =>
  Result.isSuccess(result)
    ? Effect.succeed(result.success)
    : Effect.fail(PartnerDetailsInvalid.make({ problem: result.failure }));

/** A change's value: the one it had when nothing is said, none when null, else checked. */
const changed = (
  before: string | null,
  given: string | null | undefined,
  check: (input: string) => Result.Result<string, Problem>,
) =>
  given === undefined
    ? Effect.succeed(before)
    : given === null
      ? Effect.succeed(null)
      : checked(check(given));

/**
 * One workspace's partner account, keyed by that workspace (its home): what
 * its customers see of it, where its hosted pages may send them back, and
 * the workspaces it owns, one per customer, each under the partner's own
 * id for it. Its owners and admins run it from the home workspace. It
 * closes only once it owns none, and may be opened again: `generation`
 * tells the keys of an earlier opening apart.
 */
export class Partner extends Domain.Aggregate(
  "Partner",
  {
    id: WorkspaceId,
    state: PartnerState,
    initial: { _tag: "Absent" },
    commands: [OpenPartner, GrantPartner, UpdatePartner, ClosePartner, OffboardCustomer],
    events: [CustomerAdded],
    keyOf: (command) => ("partnerId" in command ? command.partnerId : command.workspaceId),
    decide: {
      OpenPartner: Effect.fn(function* (s, cmd) {
        yield* memberWith(managePartner, cmd.workspaceId);
        if (s._tag === "Open") return yield* AlreadyPartner.make();
        const { selfService } = yield* PartnerTerms;
        if (!selfService) return yield* PartnerAccountsClosed.make();
        return [
          PartnerOpened.make({ name: cmd.name, generation: generationOf(s) + 1, by: "member" }),
        ];
      }),
      GrantPartner: Effect.fn(function* (s, cmd) {
        yield* staffOnly();
        if (s._tag === "Open") return yield* AlreadyPartner.make();
        return [
          PartnerOpened.make({ name: cmd.name, generation: generationOf(s) + 1, by: "staff" }),
        ];
      }),
      UpdatePartner: Effect.fn(function* (s, cmd) {
        yield* memberWith(managePartner, cmd.workspaceId);
        const p = yield* opened(s);
        const currentConnectOrigin = p.connectOrigin ?? null;
        const nextConnectOrigin = yield* changed(
          currentConnectOrigin,
          cmd.connectOrigin,
          connectOriginOf,
        );
        const next = {
          name: cmd.name ?? p.name,
          logoUrl: yield* changed(p.logoUrl, cmd.logoUrl, logoOf),
          accentColor: yield* changed(p.accentColor, cmd.accentColor, accentOf),
          returnOrigins:
            cmd.returnOrigins === undefined
              ? p.returnOrigins
              : yield* checked(originsOf(cmd.returnOrigins)),
          ...(nextConnectOrigin === null && currentConnectOrigin === null
            ? {}
            : { connectOrigin: nextConnectOrigin }),
          ...(currentConnectOrigin === nextConnectOrigin || currentConnectOrigin === null
            ? {}
            : { previousConnectOrigin: currentConnectOrigin }),
        };
        const same =
          next.name === p.name &&
          next.logoUrl === p.logoUrl &&
          next.accentColor === p.accentColor &&
          nextConnectOrigin === currentConnectOrigin &&
          next.returnOrigins.join("\n") === p.returnOrigins.join("\n");
        return same ? [] : [PartnerChanged.make(next)];
      }),
      ClosePartner: Effect.fn(function* (s, cmd) {
        yield* memberWith(managePartner, cmd.workspaceId);
        const p = yield* opened(s);
        const owned = Object.keys(p.customers).length;
        if (owned > 0) return yield* PartnerOwnsWorkspaces.make({ workspaces: owned });
        const previousConnectOrigin = p.connectOrigin ?? null;
        return [
          PartnerClosed.make(previousConnectOrigin === null ? {} : { previousConnectOrigin }),
        ];
      }),
      OffboardCustomer: Effect.fn(function* (s, cmd) {
        const p = yield* opened(s);
        if (!(cmd.workspaceId in p.customers))
          return yield* CustomerNotFound.make({ workspaceId: cmd.workspaceId });
        return [CustomerOffboarded.make({ workspaceId: cmd.workspaceId })];
      }),
    },
    evolve: {
      PartnerOpened: (_, e) => ({
        _tag: "Open" as const,
        generation: e.generation,
        name: e.name,
        logoUrl: null,
        accentColor: null,
        returnOrigins: [],
        customers: {},
      }),
      PartnerChanged: (s, e) =>
        whileOpen(s, (p) => ({
          ...p,
          name: e.name,
          logoUrl: e.logoUrl,
          accentColor: e.accentColor,
          returnOrigins: e.returnOrigins,
          ...(e.connectOrigin === undefined ? {} : { connectOrigin: e.connectOrigin }),
        })),
      PartnerClosed: (s) => ({ _tag: "Closed" as const, generation: generationOf(s) }),
      CustomerAdded: (s, e) =>
        whileOpen(s, (p) => ({
          ...p,
          customers: { ...p.customers, [e.workspaceId]: e.externalId },
        })),
      CustomerOffboarded: (s, e) =>
        whileOpen(s, (p) => ({
          ...p,
          customers: Object.fromEntries(
            Object.entries(p.customers).filter(([id]) => id !== e.workspaceId),
          ),
        })),
    },
  },
  {
    description:
      "One workspace's partner account: its name, logo, accent colour and return origins, and the workspaces it owns for its customers.",
  },
) {}
