# Access

The access model's `Erasure` (`ErasureLive.ts`): what deleting a workspace
and closing an account reach in every other model, over their internal
clients and the server's stores, and in Better Auth.

- A model that keeps anything of a workspace or a person has its step
  here, in the saga's order (`EraseWorkspace`, `ForgetAccount` in
  `packages/peal-domain/access`): what sends to the platforms first, social
  accounts after the senders, billing last.
- Each step sends commands named after the workspace, the person or the
  thing erased (`erase:<workspace>`, `erase:<article>`), so a step run again
  acts once. A step answers `wait` while a call may still be in flight (a
  post being sent, an article on its way, a boost that may spend), and
  `done` only once the model reads erased. Never cut a wait short.
- `test/Erasure.test.ts` plants a marker in every model, deletes the
  workspace, then reads every text and JSON column of every table, and the
  bucket's folder. A model that gains a table or a column with content
  gains its marker there.
- The legal hold comes first in a closing, only with
  `PEAL_LEGAL_RETENTION` on, and never shreds the hold's own keys. A
  workspace's deletion places no hold.
