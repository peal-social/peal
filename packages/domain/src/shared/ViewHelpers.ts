type RecordValue<T> = T extends Readonly<Record<string, infer E>> ? E : never;

/**
 * Pure map-entry updater for `@alchemy.run/domain` View `evolve` handlers.
 * Leaves the view untouched when `id` is absent so `evolve` stays total and concise.
 */
export const updateViewEntry = <
  V extends Readonly<Record<K, Readonly<Record<string, RecordValue<V[K]>>>>>,
  K extends keyof V,
>(
  view: V,
  field: K,
  id: string,
  update: (existing: RecordValue<V[K]>) => RecordValue<V[K]>,
): V => {
  const map = view[field];
  const existing = map[id];

  return existing === undefined
    ? view
    : {
        ...view,
        [field]: {
          ...map,
          [id]: update(existing),
        },
      };
};
