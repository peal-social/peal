import * as Option from "effect/Option";

// How a member's text and images become a Slack message (docs.slack.dev,
// messaging/formatting-message-text and reference/block-kit), and how Peal
// names a message. From the old server's `slack-api.ts`,
// `slack-client.ts` and `slack-message.ts`.

/**
 * A member's text as Slack takes it: `&`, `<` and `>`, Slack's control
 * characters, as HTML entities, and nothing else. Slack reads `<…>` as its
 * markup otherwise, where `<!here>` notifies a whole channel and `<@U…>` a
 * person: escaped, nothing a member types mentions anyone. Slack's own
 * formatting (`*bold*`, `_italic_`) stays.
 */
export const escapedForSlack = (text: string): string =>
  text.replaceAll(/[&<>]/gu, (character) => {
    if (character === "&") return "&amp;";
    if (character === "<") return "&lt;";
    return "&gt;";
  });

// An address in a text already escaped: up to a space, a `|` or an escaped `<` or `>`.
const addresses = /https?:\/\/(?:(?!&lt;|&gt;)[^\s|])+/gu;
// What ends a sentence after an address, rather than the address.
const trailing = /[.,!?:)\]'"]+$/u;

/**
 * An escaped text with each http(s) address written as Slack's link,
 * `<address>`: a section sent `verbatim` links nothing by itself.
 */
export const linkedForSlack = (escaped: string): string =>
  escaped.replaceAll(addresses, (found) => {
    const end = trailing.exec(found)?.[0] ?? "";
    const address = found.slice(0, found.length - end.length);
    return address === "" ? found : `<${address}>${end}`;
  });

/** The most of an image's alt text the upload and the block take. */
export const maxAltText = 1000;

/** An image block's `alt_text`, which Slack requires: the member's, or "Image". */
export const altTextOf = (altText: string): string => {
  const written = altText.trim();
  return (written === "" ? "Image" : written).slice(0, maxAltText);
};

/** A file uploaded for a message, shared nowhere until the message shows it. */
export interface UploadedFile {
  readonly id: string;
  readonly altText: string;
}

// The most text a section block's text object takes.
const maxSectionText = 3000;

export type SlackBlock =
  | {
      readonly type: "section";
      readonly text: {
        readonly type: "mrkdwn";
        readonly verbatim: true;
        readonly text: string;
      };
    }
  | {
      readonly type: "image";
      readonly alt_text: string;
      readonly slack_file: { readonly id: string };
    };

/** A message's blocks: the escaped text as a verbatim section, then each image. */
export const blocksOf = (
  escaped: string,
  files: ReadonlyArray<UploadedFile>,
): Array<SlackBlock> => {
  const linked = linkedForSlack(escaped);
  return [
    ...(escaped.trim() === ""
      ? []
      : [
          {
            type: "section" as const,
            text: {
              type: "mrkdwn" as const,
              verbatim: true as const,
              text: linked.length <= maxSectionText ? linked : escaped,
            },
          },
        ]),
    ...files.map(({ id, altText }): SlackBlock => ({
      type: "image",
      alt_text: altText,
      slack_file: { id },
    })),
  ];
};

/** A message's top-level `text`, escaped: its text, or its images' alt texts for notifications; none for neither. */
export const fallbackTextOf = (
  escaped: string,
  files: ReadonlyArray<UploadedFile>,
): Option.Option<string> => {
  if (escaped.trim() !== "") return Option.some(escaped);
  return files.length === 0
    ? Option.none()
    : Option.some(escapedForSlack(files.map(({ altText }) => altText).join(", ")));
};

/** A message the app posted: its channel and `ts`, and the files it shows, in order. */
export interface SlackMessage {
  readonly channel: string;
  readonly ts: string;
  readonly files: ReadonlyArray<string>;
}

const pattern =
  /^(?<channel>[CDG][A-Z0-9]{2,30})\/(?<ts>\d{1,12}\.\d{1,9})(?:\/(?<files>F[A-Z0-9]{2,30}(?:,F[A-Z0-9]{2,30}){0,9}))?$/u;

/** The post id of a message: `<channel>/<ts>[/<file>,<file>…]`, so an edit sends its images again and a deletion deletes them. */
export const postIdOf = (message: SlackMessage): string =>
  message.files.length === 0
    ? `${message.channel}/${message.ts}`
    : `${message.channel}/${message.ts}/${message.files.join(",")}`;

/** The message a post id names, if it is one of Peal's. */
export const messageOf = (id: string): Option.Option<SlackMessage> => {
  const groups = pattern.exec(id)?.groups;
  const channel = groups?.["channel"];
  const ts = groups?.["ts"];
  return channel === undefined || ts === undefined
    ? Option.none()
    : Option.some({ channel, ts, files: groups?.["files"]?.split(",") ?? [] });
};

/** The channel an account id names: `<team>/<channel>`, picked on Slack's page when the app was installed. */
export const channelOf = (accountId: string): Option.Option<string> =>
  Option.fromNullishOr(
    /^T[A-Z0-9]{2,30}\/(?<channel>[CDG][A-Z0-9]{2,30})$/u.exec(accountId)?.groups?.["channel"],
  );
