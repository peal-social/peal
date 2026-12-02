# Notifications

The `Notifications` model: what a workspace's members are told of the facts
other models record, in the app and by email, each person's choices, the
weekly digest and a new account's welcome. It follows Alchemy's conventions
(one building block per `<Noun>.<kind>.ts` file) and imports only
`@alchemy.run/domain`, `effect` and `peal-domain-shared`.

- `Notice/` holds one notice (`Notice`, keyed by the `NoticeId` the telling
  model makes from its fact). Another model's policy sends `IssueNotice` on
  the internal Api, with that id as the command id too; `Recipients` asks
  the `Members` directory who may read and act, and the `Addressing`
  decision settles the readers with their `Preferences`. `ResolveNotice`
  says the fact was dealt with.
- A notice is told once, ever: its aggregate outlives every command receipt
  (kept 30 days), so `IssueNotice` on a notice that exists records nothing,
  whatever it says. Never rely on the receipt for it.
- A notice is kept `keep` (180 days, `ExpireNotice`, a deadline per notice
  that `Retention` arms), then leaves every list and its history is
  compacted to one `NoticeExpired` (`Tombstone`): the id alone, so it is
  still told once. A story reads a compacted notice through `Story.state`,
  since `Story.then` sees nothing of a history compacted in the same step.
- A notice holds ids, counts, amounts, instants and reasons (`Kind`), never
  text a person wrote, a name, a handle or an address. The mailer writes the
  email from what the other models hold when it sends. Add a kind or a
  field; never rename or remove one: they are persisted.
- Personal data stays out of the model: the `Readers` system answers a
  person's language and whether their address is confirmed, and the
  `Mailer` reads the address and the name itself as it sends. Never put an
  address or a name in an event, a saga step or an external call's answer.
- Who hears and who is emailed follow `Audience.ts` and `Email.ts`, ported
  from the former server: the author whatever their role, followers,
  `everyPost`, everyone who may act for social accounts, billing and webhooks, the
  asker alone for videos, nobody who did it; billing's and ads' always by
  email, videos never, and no per-post email for a post that awaits a
  reconnection to whoever gets the social account's own. The permission strings
  there are other models'; follow their renames.
- An email is decided twice: when the notice is addressed, and again at
  each try of `SendEmail` (resolved, category off, no longer a member who
  may read: skipped). Notices told within `window` (5 minutes) of a
  person's first go in one email (`Outbox`, `CloseEmail` deadline). A try
  refused for now waits `retries`, about five hours, then is given up. A
  mailer that sends one message per notice answers `PartlySent` when the
  transport took some before refusing: no later try tells those again.
- The digest and the welcome are deadlines per person, never a scan:
  `OpenDigest` each Monday at the person's own minute (`digestAt`),
  `CheckWelcome` after each of `checks`. Each email's idempotency key is the
  same on every try, so a transport that keeps keys sends it once.
- `ForgetPerson` and `EraseWorkspace` remove what the model kept; their
  sagas run the rewrites in `Erasure/`. A projection a new rewrite reaches
  needs its `rewrite` handler.
- Every rule has a story in `test/`; `Members`, `Readers` and `Mailer` are
  stubbed there, so every outside call is asserted.
