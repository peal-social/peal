---
name: keep-predicates-pure
subject: Callbacks passed to predicate and search functions such as `every`,
  `some`, `filter`, `find` and `findFirst`, native or Effect.
requirement: A predicate only computes its answer from its arguments and values
  it closes over. It does not add to, delete from or otherwise change a
  collection, counter or other state. Compute sets, counts or folds first, then
  test them.
applicability: Reading a set built before the search is fine. A function
  stored as a value, such as the callback in `Option.some(() => cancel())`,
  is not a predicate.
purpose: A predicate's result must not depend on evaluation order or
  short-circuiting, and a reader should be able to skip it without missing a
  state change.
---

```ts
// Avoid
const seen = new Set<string>()

Array.filter(ids, (id) => {
  if (seen.has(id)) {
    return false
  }

  seen.add(id)
  return true
})

// Prefer
Array.dedupe(ids)
```
