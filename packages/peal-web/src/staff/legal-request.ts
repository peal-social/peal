import { Option, Schema } from "effect";
import { Cover, Covers, Subject } from "peal-domain-legal/Request/Scope";

/** What a legal request names: closed accounts by address, or an id. */
export const subjectKinds = ["email", "userId", "workspaceId"] as const;

export type SubjectKind = (typeof subjectKinds)[number];

export type LegalCover = typeof Cover.Type;

/** What a legal request may ask for (the model's `Cover`), in the form's order. */
export const legalCovers: readonly LegalCover[] = Cover.literals;

/** The legal request form's fields, as typed. */
export interface LegalRequestFields {
  readonly authority: string;
  readonly covers: readonly LegalCover[];
  readonly identifier: string;
  readonly kind: SubjectKind;
  readonly legalBasis: string;
  readonly reference: string;
  /** The first day of the connections asked for, as YYYY-MM-DD, or empty. */
  readonly since: string;
  /** Their last day, as YYYY-MM-DD, or empty. */
  readonly until: string;
}

/**
 * The request as the legal model's `AnswerRequest` takes it on the wire,
 * without its id: instants as ISO strings, as the Domain protocol's JSON
 * writes them.
 */
export interface LegalRequestInput {
  readonly authority: string;
  readonly covers: readonly LegalCover[];
  readonly legalBasis: string;
  readonly reference: string;
  readonly since?: string;
  readonly subject: Readonly<Partial<Record<SubjectKind, string>>>;
  readonly until?: string;
}

// The command's own rules for what the form sends, read from the wire's
// JSON as the server reads it.
const decodeWire = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      authority: Schema.NonEmptyString,
      covers: Covers,
      legalBasis: Schema.NonEmptyString,
      reference: Schema.NonEmptyString,
      since: Schema.optionalKey(Schema.DateTimeUtc),
      subject: Subject,
      until: Schema.optionalKey(Schema.DateTimeUtc),
    })
  )
);

// A day as a date field writes it. Anything else is not a period.
const day = /^\d{4}-\d{2}-\d{2}$/u;

// An end of the period: none typed, or the instant its UTC day starts or
// ends at, as ISO; none of none when what was typed is no day.
const endOf = (
  value: string,
  time: string
): Option.Option<Option.Option<string>> => {
  if (value === "") {
    return Option.some(Option.none());
  }

  const instant = `${value}T${time}Z`;

  return day.test(value) && !Number.isNaN(Date.parse(instant))
    ? Option.some(Option.some(instant))
    : Option.none();
};

/**
 * The request the form holds, as the legal model takes it, or none while
 * it lacks its authority, reference, legal basis, subject or what it
 * covers: the server records those before it shows anything, so none may
 * be missing. The period of the connections is whole UTC days, both
 * included; one that ends before it starts is the server's to refuse
 * (`InvalidPeriod`).
 */
export const legalRequestOf = (
  fields: LegalRequestFields
): Option.Option<LegalRequestInput> => {
  const identifier = fields.identifier.trim();

  if (identifier === "") {
    return Option.none();
  }

  return Option.all({
    since: endOf(fields.since, "00:00:00.000"),
    until: endOf(fields.until, "23:59:59.999"),
  }).pipe(
    Option.map(({ since, until }): LegalRequestInput => ({
      authority: fields.authority.trim(),
      covers: fields.covers,
      legalBasis: fields.legalBasis.trim(),
      reference: fields.reference.trim(),
      subject: { [fields.kind]: identifier },
      ...Option.match(since, {
        onNone: () => ({}),
        onSome: (from) => ({ since: from }),
      }),
      ...Option.match(until, {
        onNone: () => ({}),
        onSome: (to) => ({ until: to }),
      }),
    })),
    Option.filter((input) => Option.isSome(decodeWire(input)))
  );
};
