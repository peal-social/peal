"use client";

import { Effect, Exit, Option } from "effect";
import type { ChannelPlatform } from "peal-contract/platform";
import type { Login } from "peal-domain-social-accounts/Platform";
import { useState, useTransition } from "react";

import { failureOf } from "#channels/channel-refusal.ts";
import type { ChannelErrorKey } from "#channels/channel-refusal.ts";
import { startConnect } from "#channels/connect-api.ts";
import { rememberConnection } from "#channels/pending-connection.ts";

/**
 * Starts a sign-in on the platform's page, then leaves for it: from the
 * channels page, for a new account (or one of the workspace's again,
 * `socialAccountId`), or from an account picker whose choice is spent.
 */
export const useConnect = (workspaceId: string, platform: ChannelPlatform) => {
  const [error, setError] = useState<ChannelErrorKey | null>(null);
  const [isPending, startTransition] = useTransition();

  const start = (options: {
    readonly server?: string | undefined;
    readonly socialAccountId?: string | undefined;
    readonly login?: Login | undefined;
  }) => {
    startTransition(async () => {
      const exit = await Effect.runPromiseExit(
        startConnect({ platform, workspaceId, ...options })
      );

      if (Exit.isSuccess(exit)) {
        setError(null);
        rememberConnection({ platform, workspaceId });
        globalThis.location.assign(exit.value);

        return;
      }

      setError(Option.getOrElse(failureOf(exit), () => "unknown" as const));
    });
  };

  return { error, isPending, start };
};
