interface InlineSegment {
  readonly isCode: boolean;
  readonly text: string;
}

/** Splits text on backticks so Astro can render the code parts as `<code>`. */
export const inlineCodeSegments = (text: string): readonly InlineSegment[] =>
  text
    .split("`")
    .map((part, index) => ({ isCode: index % 2 === 1, text: part }))
    .filter((segment) => segment.text.length > 0);
