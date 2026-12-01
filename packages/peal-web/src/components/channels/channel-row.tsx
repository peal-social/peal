"use client";

import { useAtomSet } from "@effect/atom-react";
import { Option } from "effect";
import { RefreshCwIcon, UnplugIcon } from "lucide-react";
import { useTranslations } from "next-intl";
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
import { Avatar, AvatarFallback, AvatarImage } from "peal-ui/components/avatar";
import { Badge } from "peal-ui/components/badge";
import { Button, buttonVariants } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useTransition } from "react";

import { disconnectChannel, reconnectBy } from "#channels/accounts.ts";
import type { Channel } from "#channels/accounts.ts";
import { useChannelErrorText } from "#channels/channel-error-text.ts";
import {
  channelInitial,
  channelName,
  channelTitle,
} from "#channels/channel-name.ts";
import { failureOf } from "#channels/channel-refusal.ts";
import { categoryOf } from "#channels/platform-features.ts";
import { ChannelPower } from "#components/channels/channel-power.tsx";
import { ReconnectChat } from "#components/channels/connect-chat.tsx";
import { ReconnectWebsite } from "#components/channels/connect-website.tsx";
import { PlatformMark } from "#components/channels/platform-mark.tsx";
import { RenameChannel } from "#components/channels/rename-channel.tsx";
import type { LinkComponent } from "#components/shell/sidebar-view.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";

// A channel that posts says nothing of its state; one that does not says
// why beside its name, in the catalogue's words for it.
const badgeOf = {
  disabled: { key: "disabled", variant: "secondary" },
  pending: { key: "pending", variant: "secondary" },
  reconnectNeeded: { key: "refreshNeeded", variant: "destructive" },
} as const satisfies Record<
  Exclude<Channel["status"], "active">,
  { readonly key: string; readonly variant: string }
>;

// Connecting the channel's account again: the platform's connect form,
// which knows how this server signs in there (its page, a server to name
// first, or a secret) and connects this account again; a chat's and a
// website's in a dialog on the row, with a new secret.
const ReconnectControl = ({
  channel,
  handle,
  link: Link,
  needsReconnect,
  workspaceId,
}: {
  readonly channel: Channel;
  readonly handle: string;
  readonly link: LinkComponent;
  readonly needsReconnect: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ChannelsPage");
  const workspaceHref = useWorkspaceHref();

  if (channel.platform === "discord" || channel.platform === "telegram") {
    return (
      <ReconnectChat
        handle={handle}
        id={channel.id}
        needsReconnect={needsReconnect}
        platform={channel.platform}
        workspaceId={workspaceId}
      />
    );
  }

  if (categoryOf(channel.platform) === "website") {
    return (
      <ReconnectWebsite
        handle={channel.handle}
        id={channel.id}
        needsReconnect={needsReconnect}
        platform={channel.platform}
        workspaceId={workspaceId}
      />
    );
  }

  return (
    <Link
      href={workspaceHref(
        workspaceId,
        `/channels/new/${channel.platform}?account=${encodeURIComponent(channel.id)}`
      )}
      className={buttonVariants({
        size: "xs",
        variant: needsReconnect ? "outline" : "ghost",
      })}
      aria-label={t("reconnectAccount", {
        handle,
        platform: t("platform", { platform: channel.platform }),
      })}
    >
      <RefreshCwIcon aria-hidden />
      {t("reconnect")}
    </Link>
  );
};

interface ChannelRowProps {
  readonly canConnect: boolean;
  readonly canDisconnect: boolean;
  readonly channel: Channel;
  /** The app's link, which a view under test takes as a prop. */
  readonly link: LinkComponent;
  readonly workspaceId: string;
}

// One connected account: who it is, whether it posts, and what the member
// may do with it. The name the workspace gave it comes first; the platform's
// handle, and the name it shows there, stay beside it.
export const ChannelRow = ({
  canConnect,
  canDisconnect,
  channel,
  link,
  workspaceId,
}: ChannelRowProps) => {
  const t = useTranslations("ChannelsPage");
  const errorText = useChannelErrorText();
  const disconnect = useAtomSet(disconnectChannel, { mode: "promiseExit" });
  const [isDisconnecting, startDisconnect] = useTransition();
  const name = channelTitle(channel);
  const handle = channelName(channel);

  // Under a name of the workspace's, the platform's own name is still told.
  const account =
    channel.label === null || channel.displayName === null
      ? channel.handle
      : `${channel.displayName} · ${channel.handle}`;

  // Instagram's and LinkedIn's way in tells which sign-in reconnecting opens.
  const platformName =
    channel.login === null
      ? t("platform", { platform: channel.platform })
      : t("platformVia", {
          connection: channel.login,
          platform: channel.platform,
        });

  const handleDisconnect = () => {
    startDisconnect(async () => {
      const exit = await disconnect({ channelId: channel.id, workspaceId });

      Option.match(failureOf(exit), {
        onNone: () => {
          toast.success(t("disconnected", { handle }));
        },
        onSome: (key) => {
          toast.error(errorText(key));
        },
      });
    });
  };

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <span className="relative shrink-0">
        <Avatar>
          {channel.avatarUrl === null ? null : (
            <AvatarImage src={channel.avatarUrl} alt="" />
          )}
          <AvatarFallback>{channelInitial(channel)}</AvatarFallback>
        </Avatar>
        <span className="absolute -end-1 -bottom-1">
          <PlatformMark platform={channel.platform} size="badge" />
        </span>
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {channel.status === "active" ? null : (
            <Badge variant={badgeOf[channel.status].variant}>
              {t(`status.${badgeOf[channel.status].key}`)}
            </Badge>
          )}
        </div>
        <span className="text-muted-foreground truncate text-xs">
          {platformName} · {account}
        </span>
        {channel.status === "disabled" ? (
          <span className="text-muted-foreground text-xs">
            {t("offHint", {
              reconnect: channel.reconnectNeeded === true ? "yes" : "no",
              who: canConnect ? "you" : "other",
            })}
          </span>
        ) : null}
        {reconnectBy(channel) === null ? null : (
          <span className="text-muted-foreground text-xs">
            {t("expires", { date: new Date(reconnectBy(channel) ?? 0) })}
          </span>
        )}
        {channel.status === "pending" ? (
          <span className="text-muted-foreground text-xs">
            {t("pendingHint")}
          </span>
        ) : null}
      </div>
      {/* On a phone, a line of their own under the text, aligned with it. */}
      <div className="flex w-full flex-wrap gap-1 ps-11 sm:w-auto sm:ps-0">
        {canConnect ? (
          <RenameChannel channel={channel} workspaceId={workspaceId} />
        ) : null}
        {canConnect && channel.status !== "pending" ? (
          <ChannelPower channel={channel} workspaceId={workspaceId} />
        ) : null}
        {canConnect ? (
          <ReconnectControl
            channel={channel}
            handle={handle}
            link={link}
            needsReconnect={channel.status === "reconnectNeeded"}
            workspaceId={workspaceId}
          />
        ) : null}
        {canDisconnect ? (
          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={isDisconnecting}
                  focusableWhenDisabled
                  aria-label={
                    isDisconnecting
                      ? undefined
                      : t("disconnectAccount", { handle })
                  }
                />
              }
            >
              <UnplugIcon aria-hidden />
              {isDisconnecting ? t("disconnecting") : t("disconnect")}
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("disconnectTitle", { handle })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("disconnectDescription", { platform: channel.platform })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={handleDisconnect}
                >
                  {t("disconnect")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : null}
      </div>
    </li>
  );
};
