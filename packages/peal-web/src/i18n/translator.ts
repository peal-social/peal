import { DateTime, Option } from "effect";
import enMessages from "#messages/en.json" with { type: "json" };
import frMessages from "#messages/fr.json" with { type: "json" };
import type { Locale } from "#routes.ts";

export type Messages = typeof enMessages;

export type MessageValues = Readonly<Record<string, Date | number | string>>;

const catalogues: Readonly<Record<Locale, Record<string, unknown>>> = {
  en: enMessages,
  fr: frMessages,
};

const lookup = (catalogue: Record<string, unknown>, path: string): string | null => {
  const parts = path.split(".");
  let current: unknown = catalogue;

  for (const part of parts) {
    if (typeof current !== "object" || current === null || !(part in current)) {
      return null;
    }

    current = (current as Record<string, unknown>)[part];
  }

  return typeof current === "string" ? current : null;
};

// Lightweight ICU MessageFormat evaluator supporting:
// - `{name}` variable interpolation
// - `{count, plural, =0 {...} one {...} other {...}}` (with `#` count substitution)
// - `{kind, select, a {...} other {...}}`
const formatIcu = (template: string, values: MessageValues | undefined, locale: Locale): string => {
  if (!values || !template.includes("{")) {
    return template;
  }

  const pluralRules = new Intl.PluralRules(locale);
  let index = 0;

  const parseSegment = (stopAtBrace: boolean, hashValue?: string): string => {
    let out = "";

    while (index < template.length) {
      const ch = template[index]!;

      if (stopAtBrace && ch === "}") {
        index += 1;

        return out;
      }

      if (ch === "#" && hashValue !== undefined) {
        out += hashValue;
        index += 1;
        continue;
      }

      if (ch === "{") {
        index += 1;
        const start = index;

        while (index < template.length && template[index] !== "," && template[index] !== "}") {
          index += 1;
        }

        const key = template.slice(start, index).trim();
        const rawVal = values[key];

        if (template[index] === "}") {
          index += 1;
          out += rawVal === undefined ? `{${key}}` : String(rawVal);
          continue;
        }

        // Skip comma and read formatter type (`plural`, `select`, etc.)
        index += 1;
        const typeStart = index;

        while (index < template.length && template[index] !== "," && template[index] !== "}") {
          index += 1;
        }

        const kind = template.slice(typeStart, index).trim();

        if (template[index] === "}") {
          index += 1;

          if (kind === "number" && rawVal !== undefined) {
            out += new Intl.NumberFormat(locale).format(Number(rawVal));
          } else {
            out += rawVal === undefined ? "" : String(rawVal);
          }

          continue;
        }

        // Skip comma after kind
        index += 1;

        if (kind === "date" || kind === "time" || kind === "number") {
          const styleStart = index;

          while (index < template.length && template[index] !== "}") {
            index += 1;
          }

          const style = template.slice(styleStart, index).trim();

          if (template[index] === "}") {
            index += 1;
          }

          if (rawVal === undefined) {
            out += "";
          } else if (kind === "number") {
            out += new Intl.NumberFormat(locale).format(Number(rawVal));
          } else {
            const date =
              rawVal instanceof Date
                ? rawVal
                : Option.match(DateTime.make(rawVal), {
                    onNone: () => DateTime.toDateUtc(DateTime.makeUnsafe(0)),
                    onSome: DateTime.toDateUtc,
                  });
            const validStyle =
              style === "short" || style === "medium" || style === "long" || style === "full"
                ? style
                : "medium";
            out += new Intl.DateTimeFormat(
              locale,
              kind === "date" ? { dateStyle: validStyle } : { timeStyle: validStyle },
            ).format(date);
          }

          continue;
        }

        const branches: Record<string, string> = {};

        while (index < template.length) {
          while (index < template.length && /\s/u.test(template[index]!)) {
            index += 1;
          }

          if (template[index] === "}") {
            index += 1;
            break;
          }

          const branchStart = index;

          while (
            index < template.length &&
            template[index] !== "{" &&
            !/\s/u.test(template[index]!)
          ) {
            index += 1;
          }

          const branchKey = template.slice(branchStart, index);

          while (index < template.length && template[index] !== "{") {
            index += 1;
          }

          if (template[index] === "{") {
            index += 1;
            // Capture nested content preserving braces for recursive evaluation
            let depth = 1;
            const bodyStart = index;

            while (index < template.length && depth > 0) {
              if (template[index] === "{") {
                depth += 1;
              } else if (template[index] === "}") {
                depth -= 1;
              }

              index += 1;
            }

            branches[branchKey] = template.slice(bodyStart, index - 1);
          }
        }

        if (kind === "plural") {
          const num = Number(rawVal ?? 0);
          const exact = branches[`=${String(num)}`];
          const category = pluralRules.select(num);
          const chosen = exact ?? branches[category] ?? branches["other"] ?? "";
          const formattedNum = new Intl.NumberFormat(locale).format(num);

          out += formatIcu(chosen.replaceAll("#", formattedNum), values, locale);
        } else if (kind === "selectordinal") {
          const num = Number(rawVal ?? 0);
          const exact = branches[`=${String(num)}`];
          const category = new Intl.PluralRules(locale, { type: "ordinal" }).select(num);
          const chosen = exact ?? branches[category] ?? branches["other"] ?? "";
          const formattedNum = new Intl.NumberFormat(locale).format(num);

          out += formatIcu(chosen.replaceAll("#", formattedNum), values, locale);
        } else if (kind === "select") {
          const str = String(rawVal ?? "");
          const chosen = branches[str] ?? branches["other"] ?? "";

          out += formatIcu(chosen, values, locale);
        } else {
          out += rawVal === undefined ? "" : String(rawVal);
        }

        continue;
      }

      out += ch;
      index += 1;
    }

    return out;
  };

  return parseSegment(false);
};

export interface Translator {
  readonly locale: Locale;
  readonly timeZone: string;
  readonly hour12: boolean | undefined;
  readonly t: (key: string, values?: MessageValues) => string;
  readonly has: (key: string) => boolean;
  readonly ns: (namespace: string) => (key: string, values?: MessageValues) => string;
  readonly dateTime: (
    value: Date | number | string,
    options?: Intl.DateTimeFormatOptions,
  ) => string;
  readonly number: (value: number, options?: Intl.NumberFormatOptions) => string;
}

export const createTranslator = (
  locale: Locale,
  options?: {
    readonly timeZone?: string | undefined;
    readonly hour12?: boolean | undefined;
  },
): Translator => {
  const catalogue = catalogues[locale];
  const fallback = catalogues.en;
  const timeZone = options?.timeZone ?? "UTC";
  const hour12 = options?.hour12;

  const resolve = (fullKey: string, values?: MessageValues): string => {
    const raw = lookup(catalogue, fullKey) ?? lookup(fallback, fullKey);

    if (raw === null) {
      return fullKey;
    }

    return formatIcu(raw, values, locale);
  };

  const has = (fullKey: string): boolean =>
    lookup(catalogue, fullKey) !== null || lookup(fallback, fullKey) !== null;

  const ns =
    (namespace: string) =>
    (key: string, values?: MessageValues): string =>
      resolve(`${namespace}.${key}`, values);

  const dateTime = (value: Date | number | string, fmt?: Intl.DateTimeFormatOptions): string => {
    const date =
      value instanceof Date
        ? value
        : Option.match(DateTime.make(value), {
            onNone: () => DateTime.toDateUtc(DateTime.makeUnsafe(0)),
            onSome: DateTime.toDateUtc,
          });

    return new Intl.DateTimeFormat(locale, {
      hour12,
      timeZone,
      ...fmt,
    }).format(date);
  };

  const number = (value: number, fmt?: Intl.NumberFormatOptions): string =>
    new Intl.NumberFormat(locale, fmt).format(value);

  return {
    dateTime,
    has,
    hour12,
    locale,
    ns,
    number,
    t: resolve,
    timeZone,
  };
};
