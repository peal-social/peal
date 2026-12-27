---
name: use-named-combinators
subject: Code that transforms an Option, Result, array, record or AsyncResult,
  or converts one into another or into an Effect.
requirement: >-
  When a match, flatMap, ternary or entries round trip reproduces a
  function Effect already exports, call that function. `Option.match` with
  `onNone: () => []` and `onSome: (a) => [f(a)]` is
  `pipe(…, Option.map(f), Option.toArray)`. Use `Option.toArray` alone
  for `[]` and `[a]`. With `onSome: (a) => a`, use `Option.getOrNull`
  for a null fallback, `Option.getOrUndefined` for undefined and
  `Option.getOrElse` for another lazy default. When the Some branch
  transforms the value, `Option.map` before unwrapping is concise. Keep
  `Option.match` when its explicit None and Some branches make a projection
  clearer. A match returning only true and false to test presence is
  `Option.isSome` or `Option.isNone`. A
  flatMap of `Option.match(…, { onNone: () => [], onSome: (a) => [a] })` is
  `pipe(…, Array.map(…), Array.getSomes)`. `Object.fromEntries(Object.entries(…)…)` is a
  `Record` function (`filter`, `map`, `remove`). A `Result.match` into
  `Effect.fail`/`Effect.succeed` is `Effect.fromResult`. A lambda that only
  forwards its argument, `(a) => f(a)`, is `f`.
applicability: Keep the lambda when `f` has an optional second parameter and
  the combinator passes an index (`Array.map`, `filter`, `flatMap`), when `f`'s
  parameter is wider than the value and would widen inference, or when `f` is
  a method that needs its receiver. A match whose branches do different work,
  rather than wrap, default or unwrap, is not a hand-rolled combinator and
  stays.
purpose: A named combinator is recognized at a glance; a hand-rolled one has to
  be read branch by branch to find out it is the same thing.
---
```ts
// Avoid
Array.flatMap(row.calls ?? [], (call) =>
  Option.match(proposedChangeOf(call), {
    onNone: () => [],
    onSome: (change) => [change]
  }))
Result.match(Base64Url.decode(value), {
  onFailure: () => Effect.fail(new InvalidKey()),
  onSuccess: Effect.succeed
})

// Prefer
pipe(row.calls ?? [], Array.map(proposedChangeOf), Array.getSomes)
pipe(upload.quota, Option.map((quota) => quota.name), Option.getOrNull)
Option.match(upload.quota, { onNone: () => null, onSome: (quota) => quota.name })
pipe(Base64Url.decode(value), Result.mapError(() => new InvalidKey()), Effect.fromResult)
```
