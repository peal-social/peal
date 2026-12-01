"use client";

import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { toast } from "peal-ui/components/toast";
import { useMemo, useReducer, useRef, useState } from "react";

import { rosterAtom } from "#channels/accounts.ts";
import type { Channel } from "#channels/accounts.ts";
import { channelName } from "#channels/channel-name.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";
import { readImportFile } from "#posts/import-file.ts";
import { newImportKey } from "#posts/import-key.ts";
import { checkImport, runImport } from "#posts/import-run.ts";
import { sampleCsv } from "#posts/import-sample.ts";
import {
  canImport,
  idleImport,
  isBusy,
  nextImport,
  settle,
} from "#posts/import-state.ts";
import { oneAtATime } from "#posts/one-at-a-time.ts";

import {
  ImportChannelsView,
  ImportFileField,
  ImportHelpView,
  ImportStateView,
} from "./post-import-views.tsx";

const ignore = () => {
  // Nothing is chosen before the page hydrates: the field is disabled.
};

const noChannels: readonly Channel[] = [];

// Hands the browser a file to save, made here.
const download = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = name;
  anchor.click();
  // Some browsers start the download after the click returns.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
};

// The screen once hydrated: its requests carry the visitor's cookies,
// which only the browser sends.
const LoadedImport = ({ workspaceId }: { readonly workspaceId: string }) => {
  const workspaceHref = useWorkspaceHref();
  const t = useTranslations("Posts.Import");
  const check = useAtomSet(checkImport, { mode: "promiseExit" });
  const send = useAtomSet(runImport, { mode: "promiseExit" });
  const [state, dispatch] = useReducer(nextImport, idleImport);
  const [fileName, setFileName] = useState<string | null>(null);
  const guard = useMemo(() => oneAtATime(), []);
  const input = useRef<HTMLInputElement>(null);

  const channelsResult = useAtomValue(rosterAtom(workspaceId));

  const channels = Option.getOrElse(
    AsyncResult.value(channelsResult),
    () => noChannels
  );

  // The check's key is made before it is sent, kept only if every row
  // passes: the posts' ids derive from it, so the import makes the posts
  // the check read.
  const checkFile = async (csv: string) => {
    dispatch(
      await settle(
        "check",
        () => newImportKey(crypto),
        async (key) => await check({ csv, key, workspaceId })
      )
    );
  };

  const make = async (csv: string, key: string) => {
    dispatch(
      await settle(
        "import",
        () => key,
        async (sent) => await send({ csv, key: sent, workspaceId })
      )
    );
  };

  const handleChoose = (file: File) => {
    void guard.run(async () => {
      setFileName(file.name);

      const read = await readImportFile(file);

      dispatch({ _tag: "chosen", file: read });

      if (read._tag === "read") {
        await checkFile(read.csv);
      }
    });
  };

  const handleConfirm = () => {
    if (state._tag !== "checked" || state.key === null || !canImport(state)) {
      return;
    }

    const { csv, key } = state;

    void guard.run(async () => {
      dispatch({ _tag: "confirmed" });
      await make(csv, key);
    });
  };

  // The same step again: the same file, and for an import the same key.
  const handleRetry = () => {
    if (state._tag !== "failed") {
      return;
    }

    const { step } = state;

    void guard.run(async () => {
      dispatch({ _tag: "retried" });

      await (step._tag === "checking"
        ? checkFile(step.csv)
        : make(step.csv, step.key));
    });
  };

  const handleCopy = (channel: Channel) => {
    void navigator.clipboard
      .writeText(channel.id)
      .then(() =>
        toast.success(t("channels.copied", { channel: channelName(channel) }))
      )
      .catch(() => toast.error(t("channels.copyFailed")));
  };

  const handleSample = () => {
    download(
      t("help.sampleName"),
      sampleCsv({
        texts: [t("sample.first"), t("sample.second"), t("sample.third")],
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        year: new Date().getFullYear(),
      })
    );
  };

  const busy = isBusy(state);

  // A link to each post the import made.
  const postLinks = new Map(
    (state._tag === "imported" ? state.rows : []).flatMap((row) =>
      row._tag === "created"
        ? [
            [
              row.postId,
              <Link
                key={row.postId}
                href={workspaceHref(workspaceId, `/posts/${row.postId}`)}
                className="text-sm underline-offset-4 hover:underline"
              >
                {t("openPost")}
              </Link>,
            ] as const,
          ]
        : []
    )
  );

  // The channels, once read: their ids are what a row's channels name.
  let channelsSection = (
    <p className="text-muted-foreground text-sm" aria-busy>
      {t("channels.loading")}
    </p>
  );

  if (AsyncResult.isSuccess(channelsResult)) {
    channelsSection = (
      <ImportChannelsView channels={channels} onCopy={handleCopy} />
    );
  } else if (AsyncResult.isFailure(channelsResult)) {
    channelsSection = (
      <p className="text-muted-foreground text-sm">{t("channels.failed")}</p>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <ImportFileField
          disabled={busy}
          fileName={fileName}
          inputRef={input}
          onChoose={handleChoose}
        />
        <ImportStateView
          channels={channels}
          state={state}
          postLinks={postLinks}
          onChooseAgain={() => input.current?.click()}
          onConfirm={handleConfirm}
          onRetry={handleRetry}
        />
      </section>
      <ImportHelpView onDownloadSample={handleSample} />
      {channelsSection}
    </div>
  );
};

/**
 * Imports posts from a CSV file: the member chooses it, every row is
 * checked as a save would check it, and Import, offered once every row is
 * valid, asks once and sends each row's post under the key made when its
 * check passed. One request at a time, refused synchronously.
 */
export const PostImport = ({ workspaceId }: { readonly workspaceId: string }) =>
  useHydrated() ? (
    <LoadedImport workspaceId={workspaceId} />
  ) : (
    <ImportFileField disabled fileName={null} onChoose={ignore} />
  );
