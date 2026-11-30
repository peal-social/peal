# Media

The `Media` model: a workspace's files, from declared to deleted. It follows
Alchemy's conventions (one building block per `<Noun>.<kind>.ts` file) and
imports only `@alchemy.run/domain`, `effect` and `peal-domain-shared`.

- `Asset/` holds one file's life (`Asset`, keyed by `MediaAssetId`): pending,
  checking, uploaded (probed or why not), ready, rejected, expired, deleted.
  `Storage/` holds what each workspace's files count (`Storage`, keyed by
  `WorkspaceId`). `Systems/` declares what the model needs from outside: the
  `Bucket`, the `Probe` and the drafts' `Attachments` (external systems), and
  the `Signer` port, with `MemorySigner` for the stories.
- The bucket is a second store outside any commit. Every change it must
  follow is an event first; a policy then makes the call, at least once, so
  each call must be safe to make twice. Never call the bucket from `decide`,
  and never add a step that touches the bucket before its event.
- Room is taken with the file, in the `Creation` decision over the file and
  its workspace's `Storage`, against the `CurrentAllowance` the `Allowance`
  middleware provides (the pool's allowance and what its other workspaces
  count). It is given back by `RoomRelease`, once per file.
- Every declared file gets a deadline (`CloseUpload`, scheduled by `Expiry`
  at `windowEndsAt`, seven hours on): no sweep looks for pending uploads. No
  signed request outlives the window less an hour (`Plan.ts`), so nothing
  lands after a key was cleared; a refused or deleted file's key is cleared
  once more when its window closes.
- Signed URLs are bearer credentials: never in an event, a log or a trace.
  The `Target` and `Delivery` queries sign them when asked.
- The calls that delete fail with `FolderNotOwned` while the bucket's owner
  marker does not match this database: that check is the adapter's. The
  model keeps the bytes then; it never retries a delete around it.
- Holders (posts scheduled or publishing, articles on their way) hold a
  ready file through the internal Api, and `DeleteAsset` is refused while
  one does. Drafts never hold; `Detachment` tells them after a deletion.
- Persisted names: events, commands, `Status`, `ProbeFailure`,
  `RejectionReason` and `ContentType` values. Add, never rename.
- Every rule has a story in `test/`; the bucket, the probe and the drafts are
  stubbed there, so every outside call is asserted.
