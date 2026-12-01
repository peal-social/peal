"use client";

import { DateTime } from "effect";
import { useFormatter, useTranslations } from "next-intl";
import { maxTemplateLength as maxFeedTemplateLength } from "peal-domain-publishing/Feeds/Template";
import { Badge } from "peal-ui/components/badge";
import { Checkbox } from "peal-ui/components/checkbox";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import { Textarea } from "peal-ui/components/textarea";
import { useId } from "react";
import type { ReactNode } from "react";

import type { Channel } from "#channels/accounts.ts";
import { useChannelLabel } from "#components/channels/channel-label.ts";
import type { Feed } from "#feeds/atoms.ts";
import type { Queue } from "#queues/slots.ts";

/** One item a feed met, as `FeedItems` lists it. */
export interface ListedItem {
  readonly digest: string;
  readonly title: string | null;
  readonly link: string | null;
  readonly publishedAt: DateTime.Utc | null;
  readonly outcome: string | null;
  readonly reason: string | null;
}

/** A feed's newest items, newest first, and what became of each. */
export const FeedItemsView = ({
  items,
}: {
  readonly items: readonly ListedItem[];
}) => {
  const t = useTranslations("Feeds");
  const format = useFormatter();

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{t("items")}</h3>
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("noItems")}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {items.map((item) => (
            <li key={item.digest} className="flex flex-col">
              {item.title === null ? null : (
                <span dir="auto" className="break-words">
                  {item.title}
                </span>
              )}
              <span className="text-muted-foreground text-xs">
                {item.outcome === null
                  ? null
                  : t("item", {
                      at:
                        item.publishedAt === null
                          ? "—"
                          : format.dateTime(DateTime.toDate(item.publishedAt), {
                              dateStyle: "medium",
                            }),
                      outcome: item.outcome,
                      reason: item.reason ?? "none",
                    })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

/** What an address would make, read once: its newest items as the posts the template writes. */
export const FeedPreviewView = ({
  items,
  title,
}: {
  readonly items: readonly {
    readonly link: string | null;
    readonly text: string | null;
  }[];
  readonly title: string | null;
}) => {
  const t = useTranslations("Feeds");

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{t("previewTitle")}</h3>
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("noItems")}</p>
      ) : (
        <>
          <p className="text-sm">{t("previewOf", { title: title ?? "—" })}</p>
          <ul className="flex flex-col gap-2 text-sm">
            {items.map((item) => (
              <li
                key={item.link ?? item.text ?? ""}
                dir="auto"
                className="border-l-2 pl-3 whitespace-pre-wrap"
              >
                {item.text ?? t("nothingToPost")}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">{t("othersText")}</p>
        </>
      )}
    </section>
  );
};

/** What the form holds while a member writes a feed. */
export interface FeedDraft {
  readonly channelIds: readonly string[];
  readonly mode: "draft" | "queue";
  /** The queue's id; empty for the workspace's default. */
  readonly queueId: string;
  readonly template: string;
  readonly url: string;
}

const defaultQueue = "default";

/** A feed as a list shows it, with its actions. */
export const FeedItemView = ({
  actions,
  feed,
  highlighted = false,
  items,
}: {
  readonly actions: ReactNode;
  readonly feed: Feed;
  /** Whether the page was opened for this feed, from a notice. */
  readonly highlighted?: boolean;
  /** Its items, when shown. */
  readonly items: ReactNode;
}) => {
  const t = useTranslations("Feeds");
  const format = useFormatter();
  const titleId = useId();

  return (
    <li
      aria-labelledby={titleId}
      aria-current={highlighted ? "true" : undefined}
      className="aria-[current=true]:bg-muted/50 flex flex-col gap-3 px-4 py-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span id={titleId} className="text-sm font-medium break-all">
              {feed.title ?? feed.url}
            </span>
            <Badge variant={feed.status === "active" ? "secondary" : "outline"}>
              {t("status", { status: feed.status })}
            </Badge>
            <Badge variant="outline">{t("mode", { mode: feed.mode })}</Badge>
          </div>
          <p className="text-muted-foreground text-sm break-all">{feed.url}</p>
          {feed.status === "stopped" ? (
            <p className="text-sm">
              {t("stoppedBecause", {
                reason: feed.stopReason ?? "unreachable",
              })}
            </p>
          ) : null}
          {feed.lastFailure === null || feed.status !== "active" ? null : (
            <p className="text-sm">
              {t("failing", { failure: feed.lastFailure })}
            </p>
          )}
          {feed.status === "active" && feed.nextCheckAt !== null ? (
            <p className="text-muted-foreground text-sm">
              {t("nextRead", {
                at: format.dateTime(DateTime.toDate(feed.nextCheckAt), {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              })}
            </p>
          ) : null}
        </div>
        {actions === null ? null : (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {items}
    </li>
  );
};

/** The fields of a feed: its address, template, mode, queue, channels. */
export const FeedFieldsView = ({
  channels,
  disabled,
  draft,
  mayQueue,
  onChange,
  queues,
}: {
  readonly channels: readonly Channel[];
  readonly disabled: boolean;
  readonly draft: FeedDraft;
  /** Whether the member may schedule, as a queue needs. */
  readonly mayQueue: boolean;
  readonly onChange: (draft: FeedDraft) => void;
  readonly queues: readonly Queue[];
}) => {
  const t = useTranslations("Feeds");
  const channelLabel = useChannelLabel();
  const prefix = useId();
  const urlId = `${prefix}-url`;
  const templateId = `${prefix}-template`;
  const modeId = `${prefix}-mode`;
  const queueId = `${prefix}-queue`;

  const chosenQueue = queues.find(({ id }) => id === draft.queueId);

  return (
    <>
      <div className="flex max-w-xl flex-col gap-2">
        <Label htmlFor={urlId}>{t("url")}</Label>
        <Input
          id={urlId}
          type="url"
          inputMode="url"
          required
          placeholder="https://"
          value={draft.url}
          disabled={disabled}
          onChange={(event) => {
            onChange({ ...draft, url: event.target.value });
          }}
        />
        <p className="text-muted-foreground text-xs">{t("urlHint")}</p>
      </div>
      <div className="flex max-w-xl flex-col gap-2">
        <Label htmlFor={templateId}>{t("template")}</Label>
        <Textarea
          id={templateId}
          rows={3}
          maxLength={maxFeedTemplateLength}
          value={draft.template}
          disabled={disabled}
          onChange={(event) => {
            onChange({ ...draft, template: event.target.value });
          }}
        />
        <p className="text-muted-foreground text-xs">{t("templateHint")}</p>
      </div>
      <div className="flex max-w-sm flex-col gap-2">
        <Label id={modeId}>{t("modeLabel")}</Label>
        <Select
          value={draft.mode}
          disabled={disabled || !mayQueue}
          onValueChange={(picked) => {
            if (picked === "draft" || picked === "queue") {
              onChange({ ...draft, mode: picked });
            }
          }}
        >
          <SelectTrigger aria-labelledby={modeId}>
            <SelectValue>{t("mode", { mode: draft.mode })}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="draft">
              {t("mode", { mode: "draft" })}
            </SelectItem>
            <SelectItem value="queue">
              {t("mode", { mode: "queue" })}
            </SelectItem>
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">
          {mayQueue ? t("modeHint") : t("modeDraftsOnly")}
        </p>
      </div>
      {draft.mode === "queue" ? (
        <div className="flex max-w-sm flex-col gap-2">
          <Label id={queueId}>{t("queue")}</Label>
          <Select
            value={draft.queueId === "" ? defaultQueue : draft.queueId}
            disabled={disabled}
            onValueChange={(picked) => {
              onChange({
                ...draft,
                queueId:
                  picked === null || picked === defaultQueue ? "" : picked,
              });
            }}
          >
            <SelectTrigger aria-labelledby={queueId}>
              <SelectValue>
                {chosenQueue?.name ?? t("defaultQueue")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={defaultQueue}>{t("defaultQueue")}</SelectItem>
              {queues.map((queue) => (
                <SelectItem key={queue.id} value={queue.id}>
                  {queue.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <fieldset className="flex flex-col gap-2" disabled={disabled}>
        <legend className="mb-2 text-sm font-medium">{t("channels")}</legend>
        {channels.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noChannels")}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {channels.map((channel) => {
              const id = `${prefix}-channel-${channel.id}`;

              return (
                <li key={channel.id} className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={draft.channelIds.includes(channel.id)}
                    disabled={disabled}
                    onCheckedChange={(checked) => {
                      onChange({
                        ...draft,
                        channelIds:
                          checked === true
                            ? [...draft.channelIds, channel.id]
                            : draft.channelIds.filter(
                                (kept) => kept !== channel.id
                              ),
                      });
                    }}
                  />
                  <Label htmlFor={id}>{channelLabel(channel)}</Label>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-muted-foreground text-xs">{t("channelsHint")}</p>
      </fieldset>
    </>
  );
};
