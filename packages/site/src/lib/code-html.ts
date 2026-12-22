interface RenderedCode {
  readonly code: string;
  readonly lang: string;
}

const ENTITIES: ReadonlyMap<string, string> = new Map([
  ["&amp;", "&"],
  ["&gt;", ">"],
  ["&lt;", "<"],
  ["&quot;", '"'],
  ["&#39;", "'"],
  ["&#x27;", "'"],
]);

const decodeEntities = (text: string): string =>
  text
    .replaceAll(/&#x(?<hex>[0-9a-f]+);/giu, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replaceAll(/&#(?<dec>\d+);/gu, (_match, dec: string) =>
      String.fromCodePoint(Number(dec))
    )
    .replaceAll(
      /&(?:amp|gt|lt|quot);/gu,
      (entity) => ENTITIES.get(entity) ?? entity
    );

/** Recovers the plain text of highlighted code by reading what sits between its tags. */
export const codeTextOf = (html: string): string =>
  decodeEntities(
    [...html.matchAll(/(?:^|>)(?<text>[^<]*)/gu)]
      .map((match) => match.groups?.["text"] ?? "")
      .join("")
  ).trimEnd();

/** Reads every fenced block out of rendered MDX, in order. */
export const extractRenderedCode = (html: string): readonly RenderedCode[] =>
  [...html.matchAll(/<pre\b(?<attrs>[^>]*)>(?<body>[\s\S]*?)<\/pre>/gu)].map(
    (match) => ({
      code: codeTextOf(match.groups?.["body"] ?? ""),
      lang:
        /data-language="(?<lang>[^"]+)"/u.exec(match.groups?.["attrs"] ?? "")
          ?.groups?.["lang"] ?? "text",
    })
  );
