import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { X } from "lucide";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime } from "#lib/intl-cache";
import {
  isMissingPermissionResult,
  queryDenialMsg,
  settingsCard,
  SettingsTabEvents,
} from "#screens/settings/shared";
import { AuditLogsUI } from "#sync/domain";
import { DenialTagSchema, extractInfiniteQueryDenialTag } from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import { Input } from "#ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";

const formatAuditTimestamp = (utc: DateTime.Utc): string =>
  formatDateTime(DateTime.toEpochMillis(utc));

const shortActorId = (id: string): string => (id.length > 14 ? `${id.slice(0, 12)}…` : id);

const AuditLogMsg = UiSchema.TaggedEnum({
  ActionFilterChanged: { value: Schema.String },
  ActorFilterChanged: { value: Schema.String },
  ClearedFilters: {},
  LoadedMore: {},
  DetectedDenial: { tag: DenialTagSchema },
});

export const AuditLogSettingsTab = Html.component({
  name: "AuditLogSettingsTab",
  restore: false,
  model: Schema.Struct({
    actionFilter: Schema.String,
    actorFilter: Schema.String,
  }),
  message: AuditLogMsg,
  events: SettingsTabEvents,
  queries: {
    entries: {
      query: AuditLogsUI.List,
      args: ({ model }) => {
        const action = model.actionFilter.trim();
        const actor = model.actorFilter.trim();
        return {
          input: {
            ...(action === "" ? {} : { action }),
            ...(actor === "" ? {} : { actor }),
          },
        };
      },
      restore: false,
      onChange: (result) => {
        const denial =
          extractInfiniteQueryDenialTag(result) ?? queryDenialMsg(result, (tag) => tag) ?? null;
        return denial === null ? undefined : AuditLogMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: () => ({ actionFilter: "", actorFilter: "" }),
  update: {
    ActionFilterChanged: ($, { value }) => $.evolve({ actionFilter: value }),

    ActorFilterChanged: ($, { value }) => $.evolve({ actorFilter: value }),

    ClearedFilters: ($) => $.evolve({ actionFilter: "", actorFilter: "" }),

    LoadedMore: ($) => $.loadMore("entries"),

    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const entriesRes = h.queries.entries;
    const forbidden = isMissingPermissionResult(entriesRes);
    const data = Option.getOrUndefined(AsyncResult.value(entriesRes));
    const failed = !forbidden && AsyncResult.isFailure(entriesRes) && data === undefined;
    const hasFilter = model.actionFilter.trim() !== "" || model.actorFilter.trim() !== "";

    if (forbidden) {
      return settingsCard(
        h,
        h.p
          .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
          .children(t("settings.auditLog.permissionDenied")),
      );
    }

    const items = data?.items ?? [];
    const canLoadMore = data?.more._tag === "Available";
    const loadingMore = data?.more._tag === "Loading";

    const renderBody = () => {
      if (failed) {
        return Alert(h, {
          variant: "danger",
          role: "alert",
          class: "rounded-canvas border-0 px-4 py-3.5 text-xs",
        }).children(t("settings.auditLog.loadError"));
      }
      if (data === undefined) {
        return settingsCard(
          h,
          h.p.class("m-0 px-4 py-3.5 text-xs text-ink-tertiary").children(t("common.loading")),
        );
      }
      if (items.length === 0) {
        return settingsCard(
          h,
          h.p
            .class("m-0 px-4 py-3.5 text-xs text-ink-tertiary")
            .children(t("settings.auditLog.empty")),
        );
      }
      return h.div.class("flex flex-col gap-3").children(
        TableContainer(h, { label: t("settings.tab.auditLog") }).children(
          Table(h, { class: "text-xs" }).children(
            TableHeader(h).children(
              TableRow(h, { class: "hover:bg-transparent" }).children(
                TableHead(h).children(t("settings.auditLog.colTime")),
                TableHead(h).children(t("settings.auditLog.colAction")),
                TableHead(h).children(t("settings.auditLog.colActor")),
                TableHead(h).children(t("settings.auditLog.colSurface")),
                TableHead(h).children(t("settings.auditLog.colResult")),
              ),
            ),
            TableBody(h).children(
              ...items.map((row) =>
                TableRow(h)
                  .key(row.id)
                  .children(
                    TableCell(h, {
                      class: "whitespace-nowrap text-xs text-ink-tertiary",
                    }).children(formatAuditTimestamp(row.occurredAt)),
                    TableCell(h, { class: "font-mono text-[11px]" }).children(row.action),
                    TableCell(h, {
                      class: "whitespace-nowrap text-xs text-ink-secondary",
                    }).children(
                      `${row.actor.type === "apiKey" ? "key:" : ""}${shortActorId(row.actor.id)}`,
                    ),
                    TableCell(h, { class: "whitespace-nowrap" }).children(
                      Badge(h, { variant: "neutral" }).children(row.surface),
                    ),
                    TableCell(h, { class: "whitespace-nowrap" }).children(
                      Badge(h, {
                        variant: row.result === "success" ? "success" : "danger",
                      }).children(
                        row.reason === null ? row.result : `${row.result}: ${row.reason}`,
                      ),
                    ),
                  ),
              ),
            ),
          ),
        ),
        (canLoadMore || loadingMore) &&
          h.div.class("flex justify-center").children(
            Button(h, {
              variant: "pill",
              size: "pill",
              loading: loadingMore,
              onPress: AuditLogMsg.LoadedMore(),
            }).children(t("settings.auditLog.loadMore")),
          ),
      );
    };

    return h.div.class("flex flex-col gap-4").children(
      // Filter bar
      h.div.class("flex flex-wrap items-center gap-2").children(
        h.div.class("min-w-[180px] flex-1").children(
          Input(h, {
            element: h.input.attrs({
              type: "search",
              placeholder: t("settings.auditLog.filterAction"),
              "aria-label": t("settings.auditLog.filterAction"),
            }),
            props: { value: model.actionFilter },
            onUpdate: ({ value }) => AuditLogMsg.ActionFilterChanged({ value }),
          }),
        ),
        h.div.class("min-w-[160px] flex-1").children(
          Input(h, {
            element: h.input.attrs({
              type: "search",
              placeholder: t("settings.auditLog.filterActor"),
              "aria-label": t("settings.auditLog.filterActor"),
            }),
            props: { value: model.actorFilter },
            onUpdate: ({ value }) => AuditLogMsg.ActorFilterChanged({ value }),
          }),
        ),
        hasFilter &&
          Button(h, {
            variant: "ghost",
            size: "sm",
            onPress: AuditLogMsg.ClearedFilters(),
          }).children(icon(h, X, { class: "size-3" }), t("common.clear")),
      ),
      renderBody(),
    );
  },
});
