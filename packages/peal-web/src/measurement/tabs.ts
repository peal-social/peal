import { Effect, Option, Schema } from "effect";
import { browserLocalStorage, BrowserStorage } from "#browser/storage.ts";

/**
 * The storage key a tab of Peal writes its news to, and removes at once:
 * the browser tells every other tab of the same origin of the change.
 */
export const tabsKey = "peal.measurement-news";

/**
 * What one tab tells the others: the person's new choice, that they signed
 * out, or that someone signed in. Each then follows at once, rather than
 * when it is reloaded.
 */
export const TabNewsSchema = Schema.Union([
  Schema.Struct({
    consent: Schema.Literals(["granted", "refused"]),
    decidedAt: Schema.String,
    kind: Schema.Literal("chosen"),
  }),
  Schema.Struct({ kind: Schema.Literal("signedOut") }),
  Schema.Struct({ kind: Schema.Literal("signedIn") }),
]);

export type TabNews = typeof TabNewsSchema.Type;

/**
 * Tells the browser's other tabs: written, then removed at once, so
 * nothing stays. A browser that refuses storage tells nothing, and the
 * other tabs follow when they are shown again.
 */
export const tellTabs = (news: TabNews): void => {
  for (const storage of Option.toArray(browserLocalStorage())) {
    try {
      storage.setItem(tabsKey, JSON.stringify(news));
      storage.removeItem(tabsKey);
    } catch {
      // Nothing more to do.
    }
  }
};

/** Effect-native version of `tellTabs` backed by `BrowserStorage`. */
export const tellTabsEffect = (news: TabNews): Effect.Effect<void, never, BrowserStorage> =>
  Effect.gen(function* tell() {
    const { local } = yield* BrowserStorage;

    yield* local.set(tabsKey, JSON.stringify(news)).pipe(Effect.ignore);
    yield* local.remove(tabsKey).pipe(Effect.ignore);
  });

/** What another tab wrote, none for anything else. */
export const tabNewsOf = (written: string | null): Option.Option<TabNews> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(TabNewsSchema))(written);

/** The choice as the server last told it, or as this browser just made it. */
export interface ConsentNow {
  readonly consent: "granted" | "refused" | "undecided";
  readonly decidedAt: string | null;
}

/** A choice made in this browser, and what the server said when it was. */
export interface Chosen extends ConsentNow {
  readonly over: ConsentNow;
}

/**
 * The choice that holds: one made in this browser while the server's
 * answer is still the one it was made over, the server's once the page
 * read it again (after a refresh, another tab's choice, an expiry).
 */
export const consentNow = (server: ConsentNow, chosen: Chosen | null): ConsentNow =>
  chosen !== null &&
  chosen.over.consent === server.consent &&
  chosen.over.decidedAt === server.decidedAt
    ? { consent: chosen.consent, decidedAt: chosen.decidedAt }
    : server;

// Better Auth's `GET /api/auth/get-session`, as far as the measurement
// reads it: the person, or null for nobody.
const AnswerSchema = Schema.NullOr(Schema.Struct({ user: Schema.Struct({ id: Schema.String }) }));

/**
 * What the session's answer says against the person the page measures:
 * `same`; `changed` once nobody is signed in any more; `otherPerson` once
 * someone else signed in, in another tab. An answer it cannot read says
 * nothing changed.
 */
export const answerNews = (answer: string, userId: string): "changed" | "otherPerson" | "same" =>
  Option.match(Schema.decodeOption(Schema.fromJsonString(AnswerSchema))(answer), {
    onNone: () => "same" as const,
    onSome: (session) => {
      if (session === null) {
        return "changed" as const;
      }

      return session.user.id === userId ? ("same" as const) : ("otherPerson" as const);
    },
  });
