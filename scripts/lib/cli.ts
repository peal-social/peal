import { parseArgs } from "node:util";

import * as Predicate from "effect/Predicate";

export type ScriptFlagOptions = NonNullable<
  Parameters<typeof parseArgs>[0]
>["options"];

export type ParsedScriptFlags = ReadonlyMap<
  string,
  string | boolean | undefined
>;

const extractFlagName = (message: string): string | undefined => {
  const match = /'(?<flag>--[a-z0-9-]+)(?:[^']*)'/iu.exec(message);

  return match?.groups?.["flag"];
};

/**
 * Parses strict CLI flags via `node:util` `parseArgs`, ignoring standalone `--`
 * separators forwarded by `bun run <script> -- ...` and normalizing error text.
 */
export const parseStrictFlags = (
  argv: readonly string[],
  options: ScriptFlagOptions
): ParsedScriptFlags => {
  const normalizedArgs = argv.filter((token) => token !== "--");

  try {
    const { values } = parseArgs({
      allowPositionals: false,
      args: normalizedArgs,
      options,
      strict: true,
    });

    const entries: [string, string | boolean | undefined][] = [];

    for (const [key, value] of Object.entries(values)) {
      entries.push([
        key,
        Predicate.isString(value) || Predicate.isBoolean(value)
          ? value
          : undefined,
      ]);
    }

    return new Map(entries);
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error) {
      const flag = extractFlagName(error.message);

      if (error.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
        throw new Error(`Unknown CLI argument: ${flag ?? error.message}`, {
          cause: error,
        });
      }

      if (error.code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") {
        throw new Error(`Missing value for CLI flag ${flag ?? error.message}`, {
          cause: error,
        });
      }
    }

    throw error;
  }
};

export const readStringFlag = (
  flags: ParsedScriptFlags,
  name: string
): string | undefined => {
  const value = flags.get(name);

  return value === true || value === false ? undefined : value;
};

export const readBooleanFlag = (
  flags: ParsedScriptFlags,
  name: string
): boolean => flags.get(name) === true;
