---
name: match-query-results
subject: Effect UI views that choose what to show while a query loads, when
  it fails and when it succeeds.
requirement: >-
  Use `AsyncResult.match` for those three cases. Use `AsyncResult.builder`
  when individual error tags or a refresh need their own rendering. When a
  view needs several results together and they share one loading state and
  one failure treatment, combine them with `AsyncResult.all` and match once.
  Check for a missing item in the successful data.
applicability: >-
  Keep a single guard for a single question, such as whether to show a
  badge. Handle independently usable sections separately. `AsyncResult.all`
  returns the first result that hasn't succeeded, so an earlier loading
  query can hide a later failure. If that failure must appear immediately,
  handle it separately.
purpose: >-
  Readers can see which data a view needs and what the user sees in each
  state. A failed request shouldn't silently turn into an empty list.
---

The editor needs both lists before it can show the right boxes checked.

```ts
const choices = AsyncResult.all({
  repositories: h.queries.repositories,
  links: h.queries.links
})

return AsyncResult.match(choices, {
  onInitial: () => h.p("Loading repositories…"),
  onFailure: () => h.p("Couldn't load repositories."),
  onSuccess: ({ value }) => repositoryPicker(h, value.repositories, value.links)
})
```

If a sidebar can show the project name while the editor loads, match its
query separately. Including it in `choices` would delay the sidebar too.
