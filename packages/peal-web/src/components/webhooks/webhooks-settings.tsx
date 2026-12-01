"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Duration, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import {
  bulkResendsPerHour,
  maxResend,
  retention,
  secretOverlap,
} from "peal-domain-webhooks/Limits";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Button } from "peal-ui/components/button";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "peal-ui/components/tabs";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { SubmitEvent } from "react";

import { accountName, rosterAtom } from "#articles/sites.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import {
  anyDelivery,
  deleteEndpoint,
  deliveryPageAtom,
  endpointsAtom,
  pageKeyOf,
  resendDeliveries,
  resendDelivery,
  sendTest,
  standingAtom,
  standingKeyOf,
  updateEndpoint,
} from "#webhooks/atoms.ts";
import type { Endpoint, LogFilter } from "#webhooks/atoms.ts";
import type { Delivery } from "#webhooks/deliveries.ts";
import {
  changeOf,
  draftOf,
  emptyDraft,
  newEndpointOf,
} from "#webhooks/endpoint-draft.ts";
import type { EndpointDraft } from "#webhooks/endpoint-draft.ts";
import { webhookErrorOf, webhookErrorOfRefusal } from "#webhooks/errors.ts";
import type { WebhookError } from "#webhooks/errors.ts";
import { failedToSendAgain } from "#webhooks/failed-again.ts";
import { hostOf } from "#webhooks/host.ts";
import {
  changeWithHeaders,
  createEndpoint,
  rotateSecret,
} from "#webhooks/issue.ts";

import {
  DeliveryFilterView,
  DeliveryLogView,
  EndpointFieldsView,
  EndpointItemView,
  isEnabled,
  TestEventPicker,
  useWebhookErrorText,
  WebhookSecretView,
} from "./webhook-views.tsx";
import type { ChannelChoice } from "./webhook-views.tsx";

const retentionDays = Duration.toDays(retention);

// The workspace's social accounts, as the endpoint form offers them; none
// while they load, or for a member who may not read them.
const useChannelChoices = (workspaceId: string): readonly ChannelChoice[] =>
  Option.getOrElse(
    AsyncResult.value(useAtomValue(rosterAtom(workspaceId))),
    () => []
  ).map((account) => ({ id: account.id, label: accountName(account) }));

const failedOnly: LogFilter = {
  ...anyDelivery,
  status: Option.some("failed"),
};

/** A secret to show once, and whether it replaced another. */
interface ShownSecret {
  readonly rotated: boolean;
  readonly secret: string;
}

// Sends one delivery's event to its endpoint again, as a new run.
const SendAgain = ({
  delivery,
  workspaceId,
}: {
  readonly delivery: Delivery;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const explain = useWebhookErrorText();
  const resend = useAtomSet(resendDelivery, { mode: "promiseExit" });
  const [isSending, startSending] = useTransition();

  const handleSend = () => {
    startSending(async () => {
      const exit = await resend({
        deliveryId: delivery.deliveryId,
        endpointId: delivery.endpointId,
        workspaceId,
      });

      Option.match(webhookErrorOf(exit), {
        onNone: () => {
          toast.success(t("sentAgain"));
        },
        onSome: (error) => {
          toast.error(explain(error));
        },
      });
    });
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={isSending}
      focusableWhenDisabled
      onClick={handleSend}
    >
      {isSending ? t("sendingAgain") : t("sendAgain")}
    </Button>
  );
};

// A page of the log, then the pages after it that "Show more" opened. Each
// page starts where the one before ends; `endpointOf` names each
// delivery's endpoint in the log across endpoints.
const DeliveryPages = ({
  after,
  emptyText,
  endpointId,
  endpointOf,
  filter,
  mayManage,
  more,
  onMore,
  workspaceId,
}: {
  readonly after: Option.Option<string>;
  readonly emptyText: string;
  readonly endpointId: Option.Option<string>;
  readonly endpointOf?: (delivery: Delivery) => string;
  readonly filter: LogFilter;
  readonly mayManage: boolean;
  // How many pages to show after this one.
  readonly more: number;
  readonly onMore: () => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");

  const page = deliveryPageAtom(
    pageKeyOf(workspaceId, endpointId, after, filter)
  );

  const result = useAtomValue(page);
  const reload = useAtomRefresh(page);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => {
      if (Option.isNone(after) && value.entries.length === 0) {
        return <p className="text-muted-foreground text-sm">{emptyText}</p>;
      }

      const next = Option.fromNullOr(value.cursor);

      return (
        <>
          <DeliveryLogView
            deliveries={value.entries}
            {...(endpointOf === undefined ? {} : { endpointOf })}
            {...(mayManage
              ? {
                  actionFor: (delivery: Delivery) => (
                    <SendAgain delivery={delivery} workspaceId={workspaceId} />
                  ),
                }
              : {})}
          />
          {Option.isSome(next) && more > 0 ? (
            <DeliveryPages
              after={next}
              emptyText={emptyText}
              endpointId={endpointId}
              {...(endpointOf === undefined ? {} : { endpointOf })}
              filter={filter}
              mayManage={mayManage}
              more={more - 1}
              workspaceId={workspaceId}
              onMore={onMore}
            />
          ) : null}
          {Option.isSome(next) && more === 0 ? (
            <Button variant="outline" className="self-center" onClick={onMore}>
              {t("loadMore")}
            </Button>
          ) : null}
        </>
      );
    },
  });
};

// Sends an endpoint's failed deliveries again, oldest first, once the
// member confirmed how many and the hour's budget.
const SendAllFailed = ({
  endpoint,
  workspaceId,
}: {
  readonly endpoint: Endpoint;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const settings = useTranslations("Settings");
  const explain = useWebhookErrorText();
  const resend = useAtomSet(resendDeliveries, { mode: "promiseExit" });
  const [isSending, startSending] = useTransition();

  // The endpoint's failed deliveries, a page of as many as one call sends:
  // past it, the oldest are sent first and the rest by another call.
  const failed = Option.getOrUndefined(
    AsyncResult.value(
      useAtomValue(
        deliveryPageAtom(
          pageKeyOf(
            workspaceId,
            Option.some(endpoint.endpointId),
            Option.none(),
            failedOnly,
            maxResend
          )
        )
      )
    )
  );

  const named = failedToSendAgain(failed?.entries ?? []);
  const more = failed !== undefined && failed.cursor !== null;

  const handleSend = () => {
    const [first, ...rest] = named;

    if (first === undefined) {
      return;
    }

    startSending(async () => {
      const exit = await resend({
        deliveryIds: [first, ...rest],
        endpointId: endpoint.endpointId,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        toast.success(
          t("sentAllAgain", {
            remaining: 0,
            sent: exit.value.reply.resent.length,
            skipped: named.length - exit.value.reply.resent.length,
          })
        );

        return;
      }

      Option.match(webhookErrorOf(exit), {
        onNone: () => {
          // A failure always has a reason.
        },
        onSome: (error) => {
          toast.error(explain(error));
        },
      });
    });
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            disabled={isSending || named.length === 0}
            focusableWhenDisabled
          />
        }
      >
        {isSending ? t("sendingAllFailed") : t("sendAllFailed")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("sendAllFailedTitle", { host: hostOf(endpoint.url) })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("sendAllFailedDescription", {
              count: named.length,
              max: maxResend,
              more: more ? "true" : "false",
              perHour: bulkResendsPerHour,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={handleSend}>
            {t("sendAllFailed")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

// An endpoint's delivery log, which changes as attempts are made: the
// member refreshes it to see how a delivery ended.
const DeliveryLog = ({
  endpoint,
  mayManage,
  workspaceId,
}: {
  readonly endpoint: Endpoint;
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const titleId = useId();
  const [more, setMore] = useState(0);
  const [filter, setFilter] = useState<LogFilter>(anyDelivery);
  const endpointId = Option.some<string>(endpoint.endpointId);

  const refresh = useAtomRefresh(
    deliveryPageAtom(pageKeyOf(workspaceId, endpointId, Option.none(), filter))
  );

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="font-medium">
          {t("deliveriesTitle", { host: hostOf(endpoint.url) })}
        </h3>
        <span className="flex flex-wrap gap-2">
          {mayManage && isEnabled(endpoint) ? (
            <SendAllFailed endpoint={endpoint} workspaceId={workspaceId} />
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setMore(0);
              refresh();
            }}
          >
            {t("refresh")}
          </Button>
        </span>
      </div>
      <DeliveryFilterView
        filter={filter}
        idPrefix={endpoint.endpointId}
        onChange={(next) => {
          setMore(0);
          setFilter(next);
        }}
      />
      <DeliveryPages
        after={Option.none()}
        emptyText={t("deliveriesEmpty", { days: retentionDays })}
        endpointId={endpointId}
        filter={filter}
        mayManage={mayManage}
        more={more}
        workspaceId={workspaceId}
        onMore={() => {
          setMore((current) => current + 1);
        }}
      />
    </section>
  );
};

// An endpoint's form: its address, description, events and headers, saved
// together; a change of headers through the route that seals them.
const EditForm = ({
  endpoint,
  onClose,
  workspaceId,
}: {
  readonly endpoint: Endpoint;
  readonly onClose: () => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const settings = useTranslations("Settings");
  const update = useAtomSet(updateEndpoint, { mode: "promiseExit" });
  const reload = useAtomRefresh(endpointsAtom(workspaceId));
  const [draft, setDraft] = useState<EndpointDraft>(() => draftOf(endpoint));
  const [error, setError] = useState<WebhookError | null>(null);
  const [isPending, startTransition] = useTransition();
  const channels = useChannelChoices(workspaceId);
  const change = changeOf(draft);

  const saved = () => {
    toast.success(t("saved"));
    onClose();
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (Option.isNone(change)) {
      return;
    }

    startTransition(async () => {
      if (change.value._tag === "WithHeaders") {
        const issued = await changeWithHeaders(
          workspaceId,
          endpoint.endpointId,
          change.value.change
        );

        if (issued._tag === "Refused") {
          setError(webhookErrorOfRefusal(issued));
        } else {
          reload();
          saved();
        }

        return;
      }

      const exit = await update({
        change: change.value.change,
        endpointId: endpoint.endpointId,
        workspaceId,
      });

      Option.match(webhookErrorOf(exit), {
        onNone: saved,
        onSome: setError,
      });
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <EndpointFieldsView
        channels={channels}
        draft={draft}
        error={error}
        disabled={isPending}
        idPrefix={endpoint.endpointId}
        withEnabled={false}
        onChange={setDraft}
      />
      <div className="flex gap-2">
        <Button
          type="submit"
          disabled={isPending || Option.isNone(change)}
          focusableWhenDisabled
        >
          {isPending ? settings("saving") : t("save")}
        </Button>
        <Button variant="outline" disabled={isPending} onClick={onClose}>
          {settings("cancel")}
        </Button>
      </div>
    </form>
  );
};

// What a manager does to an endpoint: edit it, turn it off or on, try it,
// rotate its secret, and delete it, the last two once confirmed.
const EndpointActions = ({
  describedBy,
  endpoint,
  onEdit,
  onSecret,
  workspaceId,
}: {
  readonly describedBy: string;
  readonly endpoint: Endpoint;
  readonly onEdit: () => void;
  readonly onSecret: (shown: ShownSecret) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const settings = useTranslations("Settings");
  const explain = useWebhookErrorText();
  const update = useAtomSet(updateEndpoint, { mode: "promiseExit" });
  const remove = useAtomSet(deleteEndpoint, { mode: "promiseExit" });
  const test = useAtomSet(sendTest, { mode: "promiseExit" });
  const reload = useAtomRefresh(endpointsAtom(workspaceId));
  const [isSwitching, startSwitching] = useTransition();
  const [isTesting, startTesting] = useTransition();
  const [isRotating, startRotating] = useTransition();
  const [isDeleting, startDeleting] = useTransition();

  const [testType, setTestType] = useState<Option.Option<SubscribableType>>(
    Option.none()
  );

  const testTypeId = useId();
  const target = { endpointId: endpoint.endpointId, workspaceId };
  const host = hostOf(endpoint.url);
  const enabled = isEnabled(endpoint);

  const failed = (error: WebhookError) => {
    toast.error(explain(error));
  };

  const handleSwitch = () => {
    startSwitching(async () => {
      const exit = await update({ ...target, change: { enabled: !enabled } });

      Option.match(webhookErrorOf(exit), {
        onNone: () => {
          toast.success(enabled ? t("turnedOff") : t("turnedOn"));
        },
        onSome: failed,
      });
    });
  };

  const handleTest = () => {
    startTesting(async () => {
      const exit = await test({ ...target, type: testType });

      Option.match(webhookErrorOf(exit), {
        onNone: () => {
          toast.success(
            Option.isSome(testType) ? t("sampleSent") : t("testSent")
          );
        },
        onSome: failed,
      });
    });
  };

  const handleRotate = () => {
    startRotating(async () => {
      const issued = await rotateSecret(workspaceId, endpoint.endpointId);

      if (issued._tag === "Secret") {
        reload();
        onSecret({ rotated: true, secret: issued.secret });
      } else if (issued._tag === "Refused") {
        failed(webhookErrorOfRefusal(issued));
      }
    });
  };

  const handleDelete = () => {
    startDeleting(async () => {
      const exit = await remove(target);

      Option.match(webhookErrorOf(exit), {
        onNone: () => {
          toast.success(t("deleted"));
        },
        onSome: failed,
      });
    });
  };

  const switching = enabled ? t("turningOff") : t("turningOn");
  const switchTo = enabled ? t("turnOff") : t("turnOn");

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-describedby={describedBy}
        onClick={onEdit}
      >
        {t("edit")}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={isSwitching}
        focusableWhenDisabled
        aria-describedby={describedBy}
        onClick={handleSwitch}
      >
        {isSwitching ? switching : switchTo}
      </Button>
      {enabled ? (
        <span className="flex flex-wrap items-center gap-2">
          <TestEventPicker
            id={testTypeId}
            value={testType}
            onChange={setTestType}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={isTesting}
            focusableWhenDisabled
            aria-describedby={describedBy}
            onClick={handleTest}
          >
            {isTesting ? t("sendingTest") : t("sendTest")}
          </Button>
        </span>
      ) : null}
      <AlertDialog>
        <AlertDialogTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              disabled={isRotating}
              focusableWhenDisabled
              aria-describedby={describedBy}
            />
          }
        >
          {isRotating ? t("rotating") : t("rotate")}
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("rotateTitle", { host })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("rotateDescription", {
                hours: Duration.toHours(secretOverlap),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleRotate}>
              {t("rotate")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog>
        <AlertDialogTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              disabled={isDeleting}
              focusableWhenDisabled
              aria-describedby={describedBy}
            />
          }
        >
          {isDeleting ? t("deleting") : t("delete")}
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteTitle", { host })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDelete}>
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

type Panel = "deliveries" | "edit" | "none";

// One endpoint, with what the member opened under it: its form, or its
// deliveries.
const EndpointRow = ({
  endpoint,
  mayManage,
  onSecret,
  workspaceId,
}: {
  readonly endpoint: Endpoint;
  readonly mayManage: boolean;
  readonly onSecret: (shown: ShownSecret) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const urlId = useId();
  const [panel, setPanel] = useState<Panel>("none");

  const standing = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        standingAtom(standingKeyOf(workspaceId, endpoint.endpointId))
      )
    )
  );

  const close = () => {
    setPanel("none");
  };

  return (
    <EndpointItemView
      endpoint={endpoint}
      standing={standing}
      urlId={urlId}
      actions={
        <>
          {mayManage ? (
            <EndpointActions
              describedBy={urlId}
              endpoint={endpoint}
              workspaceId={workspaceId}
              onSecret={onSecret}
              onEdit={() => {
                setPanel("edit");
              }}
            />
          ) : null}
          <Button
            variant="outline"
            size="sm"
            aria-describedby={urlId}
            aria-expanded={panel === "deliveries"}
            onClick={() => {
              setPanel(panel === "deliveries" ? "none" : "deliveries");
            }}
          >
            {panel === "deliveries" ? t("hideDeliveries") : t("showDeliveries")}
          </Button>
        </>
      }
    >
      {panel === "edit" ? (
        <EditForm
          endpoint={endpoint}
          workspaceId={workspaceId}
          onClose={close}
        />
      ) : null}
      {panel === "deliveries" ? (
        <DeliveryLog
          endpoint={endpoint}
          mayManage={mayManage}
          workspaceId={workspaceId}
        />
      ) : null}
    </EndpointItemView>
  );
};

const LoadedEndpoints = ({
  mayManage,
  onSecret,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly onSecret: (shown: ShownSecret) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const atom = endpointsAtom(workspaceId);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) =>
      value.length === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y">
          {value.map((endpoint) => (
            <EndpointRow
              key={endpoint.endpointId}
              endpoint={endpoint}
              mayManage={mayManage}
              workspaceId={workspaceId}
              onSecret={onSecret}
            />
          ))}
        </ul>
      ),
  });
};

// The workspace's failed deliveries across its endpoints, a page at a
// time, each named by its endpoint's host and sent again on its own.
const FailedDeliveries = ({
  mayManage,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const [more, setMore] = useState(0);

  const endpoints = Option.getOrElse(
    AsyncResult.value(useAtomValue(endpointsAtom(workspaceId))),
    (): readonly Endpoint[] => []
  );

  const hosts = new Map<string, string>(
    endpoints.map((endpoint) => [endpoint.endpointId, hostOf(endpoint.url)])
  );

  const refresh = useAtomRefresh(
    deliveryPageAtom(
      pageKeyOf(workspaceId, Option.none(), Option.none(), failedOnly)
    )
  );

  return (
    <section
      aria-labelledby="failed-deliveries-title"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="failed-deliveries-title" className="text-xl font-semibold">
          {t("failedTitle")}
        </h2>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setMore(0);
            refresh();
          }}
        >
          {t("refresh")}
        </Button>
      </div>
      <DeliveryPages
        after={Option.none()}
        emptyText={t("failedEmpty", { days: retentionDays })}
        endpointId={Option.none()}
        endpointOf={(delivery) =>
          hosts.get(delivery.endpointId) ?? delivery.endpointId
        }
        filter={failedOnly}
        mayManage={mayManage}
        more={more}
        workspaceId={workspaceId}
        onMore={() => {
          setMore((current) => current + 1);
        }}
      />
    </section>
  );
};

// A new endpoint: its address, what it is for, its events, and whether it
// starts on. Made through the route that draws its secret.
const CreateForm = ({
  onSecret,
  workspaceId,
}: {
  readonly onSecret: (shown: ShownSecret) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const reload = useAtomRefresh(endpointsAtom(workspaceId));
  const [draft, setDraft] = useState<EndpointDraft>(emptyDraft);
  const [error, setError] = useState<WebhookError | null>(null);
  const [isPending, startTransition] = useTransition();
  const channels = useChannelChoices(workspaceId);
  const payload = newEndpointOf(draft);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (Option.isNone(payload)) {
      return;
    }

    startTransition(async () => {
      const issued = await createEndpoint(workspaceId, payload.value);

      if (issued._tag === "Secret") {
        setError(null);
        setDraft(emptyDraft);
        reload();
        onSecret({ rotated: false, secret: issued.secret });
      } else if (issued._tag === "Refused") {
        setError(webhookErrorOfRefusal(issued));
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <EndpointFieldsView
        channels={channels}
        draft={draft}
        error={error}
        disabled={isPending}
        idPrefix="new"
        withEnabled
        onChange={setDraft}
      />
      <div>
        <Button
          type="submit"
          disabled={isPending || Option.isNone(payload)}
          focusableWhenDisabled
        >
          {isPending ? t("creating") : t("create")}
        </Button>
      </div>
    </form>
  );
};

/**
 * The workspace's webhook endpoints: the list, with each one's deliveries,
 * a form to add one for those who manage webhooks, and a signing secret
 * once, right after it was made.
 */
export const WebhooksSettings = ({
  mayManage,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Webhooks");
  const hydrated = useHydrated();
  const [shown, setShown] = useState<ShownSecret | null>(null);

  const handleCopy = (secret: string) => () => {
    void navigator.clipboard
      .writeText(secret)
      .then(() => toast.success(t("copied")))
      .catch(() => toast.error(t("copyFailed")));
  };

  return (
    <div className="flex flex-col gap-8">
      {shown === null ? null : (
        <WebhookSecretView
          rotated={shown.rotated}
          secret={shown.secret}
          onCopy={handleCopy(shown.secret)}
          onDone={() => {
            setShown(null);
          }}
        />
      )}
      <Tabs defaultValue="endpoints">
        <TabsList>
          <TabsTrigger value="endpoints">{t("tabEndpoints")}</TabsTrigger>
          <TabsTrigger value="failed">{t("tabFailed")}</TabsTrigger>
        </TabsList>
        <TabsContent value="endpoints">
          <section
            aria-labelledby="webhooks-title"
            className="flex flex-col gap-2"
          >
            <h2 id="webhooks-title" className="text-xl font-semibold">
              {t("listTitle")}
            </h2>
            {hydrated ? (
              <LoadedEndpoints
                mayManage={mayManage}
                workspaceId={workspaceId}
                onSecret={setShown}
              />
            ) : (
              <SettingsLoading />
            )}
          </section>
        </TabsContent>
        <TabsContent value="failed">
          {hydrated ? (
            <FailedDeliveries mayManage={mayManage} workspaceId={workspaceId} />
          ) : (
            <SettingsLoading />
          )}
        </TabsContent>
      </Tabs>
      {mayManage ? (
        <section
          aria-labelledby="create-webhook-title"
          className="flex flex-col gap-4"
        >
          <h2 id="create-webhook-title" className="text-xl font-semibold">
            {t("createTitle")}
          </h2>
          <CreateForm workspaceId={workspaceId} onSecret={setShown} />
        </section>
      ) : null}
    </div>
  );
};
