---
name: carry-requirements-through-view-helpers
subject: Application-owned Effect UI view helpers that take content and place
  it, such as a page frame, a header, a tooltip wrapper or a menu trigger.
requirement: >-
  Make the helper generic in its content's requirements and carry them to its
  result: `<Message, R = never>(content: View.Content<Message, R>)`. Do not
  annotate passed-through content as `View.Content<Message, any>`, or as
  `View.Children<Message>`, whose requirement defaults to `any`.
applicability: >-
  Give `R` the default `never`, or a helper handed `null` infers `unknown`. A
  helper that renders only its own elements and takes no content has nothing
  to carry.
purpose: >-
  One `any` in a shared helper erases the service requirements of every
  component that uses it, so a provider can be left out at the entry and the
  application still compiles. With the requirements carried, the root's
  requirements are inferred from what it mounts and need no hand-kept list.
---
```diff
- export const page = <Message>(h: Html.H<Message>, body: View.Content<Message, any>) =>
+ export const page = <Message, R = never>(h: Html.H<Message>, body: View.Content<Message, R>) =>
    h.main.class(styles.page).children(body)
```

A type test at the entry keeps it true: the root's requirements are not `any`, and removing one provider leaves exactly that service unmet.
