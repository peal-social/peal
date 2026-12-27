import type * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";

/** `store`, where every method `isBroken` names fails with `failure`, as when PostgreSQL is away. */
export const breakableStore = <S extends object, E>(
  store: S,
  isBroken: (method: string) => boolean,
  failure: Effect.Effect<never, E>,
): S =>
  new Proxy(store, {
    get: (target, name) => {
      const method = Struct.keys(target).find((key) => key === name);
      if (method === undefined) {
        return undefined;
      }

      return isBroken(method) ? () => failure : target[method];
    },
  });
