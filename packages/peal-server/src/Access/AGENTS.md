# Access

`Erasure` (`ErasureLive.ts`): workspace deletion and account closing across
every model's internal clients, server stores and Better Auth.

- Every model holding workspace or user data joins the saga in order
  (`EraseWorkspace`, `ForgetAccount` in `packages/peal-domain/access`):
  platform senders first, social accounts after senders, billing last.
- Steps issue deterministic commands (`erase:<workspace>`, `erase:<article>`)
  for idempotency, answer `wait` while calls may still be in flight (posts,
  articles, boosts), and answer `done` only once the model reads erased. Never
  cut a wait short.
- `test/Erasure.test.ts` plants a marker in every model, deletes the workspace,
  and scans every text/JSON column and bucket folder. Add a marker there when a
  model gains a table or content column.
- Legal holds run first on account closing, only with `PEAL_LEGAL_RETENTION`
  on, and never shred hold keys. Workspace deletion places no hold.
- Keep `IdClaim` through workspace erasure so an erased workspace id is never
  reused (preventing new workspaces from matching old billing, keys or links).
- Account closing deletes/leaves workspaces in rounds until none remain, then
  runs a post-sign-out `sweep`; system-deleted workspaces re-check
  `StillShared`, and sole ownership with other members refuses cleanly
  (`EndClosing` `lastOwner`). The agent step erases `Desks` conversations and
  personal skills, workspace skills, and author names (`ForgetAuthor`).
- Invitee emails are the access model's only sealed value: `AccessVault.ts`
  (keys wrapped under `PEAL_ACCESS_ROOT_KEY`) is given only to the model and
  `Addressing`. Lookups/comparisons use the keyed digest in
  `InviteeAddresses.ts` (`BETTER_AUTH_SECRET`: routes, `Memberships`,
  `AddressingLive`). Never store or log the plain address elsewhere.
