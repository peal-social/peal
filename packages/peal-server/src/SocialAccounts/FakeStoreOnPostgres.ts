import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import { fakeStateOnPostgres } from "../SharedFakeState.ts";
import { emptyFakeState, FakeState } from "./FakePlatform.ts";

/**
 * The fake platform's state shared by every process of a developer's
 * stage (`SharedFakeState.ts`): the test routes set its mode and read its
 * calls on the Api, while the runners make the calls.
 */
export const fakeStoreOnPostgres = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  fakeStateOnPostgres(url, "platform", FakeState, emptyFakeState);
