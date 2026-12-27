---
name: drop-command-results-nobody-reads
subject: Effect UI commands whose successful result no `update` handler uses,
  such as showing a toast or a best-effort write.
requirement: >-
  Run the command through `Command.asNoop`. Do not declare a message for the
  result, map the command to it, and handle it with an arm that returns the
  model unchanged.
applicability: >-
  A command whose failure a person must be told about still needs a failure
  message; use `Command.match` and send only that. If the result is ignored
  because the work is best-effort, record that choice once, inside the
  command, and never report an ignored failure as a success.
purpose: >-
  Every message in a component's trace is a fact something acts on, and every
  `update` arm decides something.
---
```diff
- ShowedToast: {},
- Command.map(Toast.Show.make({ id, title, tone }), () => Message.ShowedToast())
- ShowedToast: ($) => $.model
+ Command.asNoop(Toast.Show.make({ id, title, tone }))
```

A Story can still assert the command and its arguments.
