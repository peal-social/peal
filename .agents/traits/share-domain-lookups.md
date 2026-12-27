---
name: share-domain-lookups
subject: Pages or components that repeat the same domain lookup or selection
  rule.
requirement: >-
  When a second caller needs the same rule, put one pure function in the
  domain module that owns the data. Give it the data and the selection
  criteria. Return an `Option` when a lookup can miss. Each caller decides
  how to handle loading, failure and absence and what to render.
applicability: >-
  Leave a short, obvious lookup used once inline. Share a rule when the
  callers should change together. Using the same array helper with different
  criteria is incidental. Keep client-only selections in the client domain.
purpose: >-
  A change to how a record is identified reaches every screen that looks
  it up, even when those screens handle a missing record differently.
---

The project page and the editor both look up the project named in the URL.
The domain function takes the loaded list and its key.

```ts
// domain/projects/Projects.ts
export const findProject = (projects: ReadonlyArray<Project.Listed>, projectId: Ids.ProjectId) =>
  Array.findFirst(projects, (project) => project.projectId === projectId)
```

```diff
- const maybeProject = Array.findFirst(projects, (project) => project.projectId === projectId)
+ const maybeProject = Projects.findProject(projects, projectId)
```

If one page needs the first editable project, that's a different question.
Give it its own selection instead of adding a flag to `findProject`.
