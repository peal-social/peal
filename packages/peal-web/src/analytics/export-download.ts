import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Command } from "effect/ui";
import { HtmlFiles } from "effect/ui/html";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

/** The name of the file an answer's `Content-Disposition` gives, if any. */
export const fileNameOf = (disposition: string | null): string | null =>
  /filename="(?<name>[^"]+)"/u.exec(disposition ?? "")?.groups?.["name"] ?? null;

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

export const ExportOutcomeSchema = Schema.Literals([
  "File",
  "Failed",
  "Refused",
  "SignedOut",
  "TwoStepRequired",
]);

/** What became of a download, for the page to tell. */
export type ExportOutcome = typeof ExportOutcomeSchema.Type;

// The export route words a refusal by the model's tag, as `code`.
const decodeCode = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }));

const refusalOf = (code: string | undefined): Exclude<ExportAnswer["_tag"], "File"> => {
  if (code === "NotSignedIn" || code === "Unauthorized") {
    return "SignedOut";
  }

  if (code === "SecondStepRequired") {
    return "TwoStepRequired";
  }

  return code === "MissingPermission" ? "Refused" : "Failed";
};

/**
 * Fetches an export of the workspace's analytics using the `HttpClient`
 * provided by the Effect runtime, naming the workspace in its header.
 */
export const fetchExportWithClient = (
  workspaceId: string,
  url: string,
  baseUrl = "",
): Effect.Effect<ExportAnswer, never, HttpClient.HttpClient> =>
  Effect.gen(function* fetched() {
    const client = yield* HttpClient.HttpClient;

    const answer = yield* client.execute(
      HttpClientRequest.get(`${baseUrl}${url}`, {
        headers: { [workspaceHeader]: workspaceId },
      }),
    );

    if (answer.status === 401) {
      return { _tag: "SignedOut" as const };
    }

    if (answer.status >= 300) {
      const code = decodeCode(yield* answer.json).pipe(
        Option.map((refusal) => refusal.code),
        Option.getOrUndefined,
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
  }).pipe(Effect.orElseSucceed(() => ({ _tag: "Failed" as const })));

/**
 * Fetches an export of the workspace's analytics with the visitor's cookie
 * via `FetchHttpClient.layer`.
 */
export const fetchExport = (
  workspaceId: string,
  url: string,
  baseUrl = "",
): Effect.Effect<ExportAnswer> =>
  fetchExportWithClient(workspaceId, url, baseUrl).pipe(Effect.provide(FetchHttpClient.layer));

/**
 * Fetches an analytics export via `HttpClient` and hands the resulting `File`
 * to Effect UI's `HtmlFiles.download` (testable via `TestFiles` with no manual
 * anchor/object-URL lifecycle).
 */
export const downloadExportEffect = ({
  baseUrl = "",
  fallbackName,
  url,
  workspaceId,
}: {
  readonly baseUrl?: string;
  readonly fallbackName: string;
  readonly url: string;
  readonly workspaceId: string;
}): Effect.Effect<ExportOutcome, never, HttpClient.HttpClient> =>
  Effect.gen(function* download() {
    const answer = yield* fetchExportWithClient(workspaceId, url, baseUrl);

    if (answer._tag !== "File") {
      return answer._tag;
    }

    const fileName = answer.name ?? fallbackName;
    const type = answer.file.type === "" ? "text/csv" : answer.file.type;

    yield* HtmlFiles.download(new File([answer.file], fileName, { type }));

    return "File" as const;
  });

/**
 * Effect UI `Command.Service` that fetches and downloads an analytics export
 * through `HttpClient` and `HtmlFiles.download`.
 */
export class DownloadExportCommand extends Command.Service<DownloadExportCommand>()(
  "peal/Analytics/DownloadExport",
  {
    args: Schema.Struct({
      fallbackName: Schema.String,
      url: Schema.String,
      workspaceId: Schema.String,
    }),
    success: ExportOutcomeSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const client = yield* HttpClient.HttpClient;

      return (args) =>
        downloadExportEffect(args).pipe(Effect.provideService(HttpClient.HttpClient, client));
    }),
  );
}
