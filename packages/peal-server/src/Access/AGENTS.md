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
- A workspace's id is never a second workspace's: access keeps its
  `IdClaim` through the erasure, so nothing another model still holds of
  an erased workspace (its billing, a key, a link) is found again by a new
  one under the same id.
- A closing account deletes or leaves its workspaces in rounds until none
  is left, then once more after sign-in forgot it (`sweep`), when no
  session of theirs can make or join one; a workspace the system deletes
  is read again (`StillShared`), and one the person is the only owner of,
  with others in it, refuses the closing (`EndClosing` `lastOwner`), never
  a run that dies.
- The agent's step erases each conversation and each person's own skills
  of the workspace from its `Desks`, and its skills; a closing person's
  forgetting erases theirs in the workspaces they leave and their name on
  the workspace's skills (`ForgetAuthor`).
- An invitee's address is the access model's only sealed value: its own
  Vault (`AccessVault.ts`, keys on the model's host wrapped under
  `PEAL_ACCESS_ROOT_KEY`) is given to the model and `Addressing` alone.
  Everything that compares or finds an invitation by address uses the
  keyed digest of `InviteeAddresses.ts` (under `BETTER_AUTH_SECRET`):
  the invitation routes, the sign-up gate (`Memberships`) and
  `AddressingLive`, which reads the plain address an `Invite` brings
  before the model seals it. Never keep or log the address elsewhere.
