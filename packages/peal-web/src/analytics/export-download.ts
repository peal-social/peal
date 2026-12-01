import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

/** The name of the file an answer's `Content-Disposition` gives, if any. */
export const fileNameOf = (disposition: string | null): string | null =>
  /filename="(?<name>[^"]+)"/u.exec(disposition ?? "")?.groups?.["name"] ??
  null;

/**
 * What the server answered a request for an export: the file, under the
 * name the server gives if it gives one; a session that ran out or was
 * signed out; a member who may not read the numbers; a workspace that now
 * requires two-step verification; or anything else, the server's or the
 * network's.
 */
export type ExportAnswer =
  | {
      readonly _tag: "File";
      readonly file: Blob;
      readonly name: string | null;
    }
  | { readonly _tag: "Failed" | "Refused" | "SignedOut" | "TwoStepRequired" };

// The export route words a refusal by the model's tag, as `code`.
const decodeCode = Schema.decodeUnknownOption(
  Schema.Struct({ code: Schema.String })
);

const refusalOf = (
  code: string | undefined
): Exclude<ExportAnswer["_tag"], "File"> => {
  if (code === "NotSignedIn" || code === "Unauthorized") {
    return "SignedOut";
  }

  if (code === "SecondStepRequired") {
    return "TwoStepRequired";
  }

  return code === "MissingPermission" ? "Refused" : "Failed";
};

/**
 * Fetches an export of the workspace's analytics with the visitor's
 * cookie, the workspace named in its header: a link cannot carry it,
 * hence the fetch. The server reads it through the analytics model, which
 * refuses it as any read.
 */
export const fetchExport = (
  workspaceId: string,
  url: string,
  baseUrl = ""
): Effect.Effect<ExportAnswer> =>
  Effect.gen(function* fetched() {
    const client = yield* HttpClient.HttpClient;

    const answer = yield* client.execute(
      HttpClientRequest.get(`${baseUrl}${url}`, {
        headers: { [workspaceHeader]: workspaceId },
      })
    );

    if (answer.status === 401) {
      return { _tag: "SignedOut" as const };
    }

    if (answer.status >= 300) {
      const code = decodeCode(yield* answer.json).pipe(
        Option.map((refusal) => refusal.code),
        Option.getOrUndefined
      );

      return { _tag: refusalOf(code) };
    }

    const bytes = yield* answer.arrayBuffer;

    return {
      _tag: "File" as const,
      file: new Blob([bytes], {
        type: answer.headers["content-type"] ?? "text/csv",
      }),
      name: fileNameOf(answer.headers["content-disposition"] ?? null),
    };
  }).pipe(
    Effect.catch(() => Effect.succeed({ _tag: "Failed" as const })),
    Effect.provide(FetchHttpClient.layer)
  );

/** What became of a download, for the page to tell. */
export type ExportOutcome = ExportAnswer["_tag"];

/**
 * Saves an export of the workspace's analytics under the name the server
 * gives, else `fallbackName`, and answers what became of it. The anchor is
 * put in the document for its click, as some browsers ignore one outside.
 */
export const downloadExport = async (
  workspaceId: string,
  url: string,
  fallbackName: string
): Promise<ExportOutcome> => {
  const answer = await Effect.runPromise(fetchExport(workspaceId, url));

  if (answer._tag !== "File") {
    return answer._tag;
  }

  const href = URL.createObjectURL(answer.file);
  const anchor = document.createElement("a");

  anchor.href = href;
  anchor.download = answer.name ?? fallbackName;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Some browsers start the download after the click returns.
  setTimeout(() => {
    URL.revokeObjectURL(href);
  }, 1000);

  return "File";
};
