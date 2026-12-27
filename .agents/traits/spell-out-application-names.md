---
name: spell-out-application-names
subject: Names the application chooses, including local variables, fields,
  functions, types, callback parameters, destructured aliases and test helpers.
requirement: >-
  Write each word in full, even in a one-line callback or inside a longer
  name. Use `project` for a project, `repository` for a repository and
  `maybeRepository` for an optional repository. When the field alone is
  enough, destructure it by name.
applicability: >-
  Keep names supplied by a library or protocol, such as a JWT's `iat` field,
  and established terms such as `id`, `URL` and `HTTP`. Keep Effect UI's
  `h` for the view helper and `$` for the update context. A local name for
  a value read from an external field still follows this rule.
purpose: Readers can tell what a value represents without tracing it back to
  its declaration or guessing which word a letter stands for.
---

```diff
- Array.findFirst(projects, (p) => p.projectId === projectId)
+ Array.findFirst(projects, (project) => project.projectId === projectId)

- Array.map(repos, (r) => r.repoId)
+ Array.map(repositories, ({ repositoryId }) => repositoryId)

- const ts = claims.iat
+ const issuedAt = claims.iat
```
