# Media

The `Media` model manages a workspace's files (`Asset`) and quota (`Storage`) from declared to deleted.

- **Bucket is event-first:** The bucket is a second store outside any commit. Record the event first, then let a policy make the at-least-once bucket call (every call must be idempotent). Never call the bucket from `decide` or before its event commits.
- **Storage room:** Reserved atomically with the file in `Creation` (`Asset` + `Storage`) against `Allowance` middleware's `CurrentAllowance`, and returned once by `RoomRelease`.
- **Upload deadline & signed URL lifetime:** Every declared file schedules `CloseUpload` via `Expiry` at `windowEndsAt` (7 hours; no sweep). Signed URLs live at most `window - 1h` (`Plan.ts`) so uploads cannot land after a key is cleared; refused or deleted keys are cleared once more at window close.
- **Signed URLs are bearer credentials:** Never store them in an event, log or trace. `Target` and `Delivery` sign on demand.
- **`FolderNotOwned` guard:** Deletes fail with `FolderNotOwned` when the bucket's owner marker does not match this database (enforced by the adapter). The model keeps the bytes and never retries around it.
- **Holders:** Scheduled/publishing posts and in-flight articles hold ready files via the internal Api; `DeleteAsset` is refused while held. Drafts never hold (`Detachment` notifies them after deletion).
- **Persisted names:** Events, commands, `Status`, `ProbeFailure`, `RejectionReason` and `ContentType` values are add-only — never rename.
- **Tests:** Stories in `test/` stub `Bucket`, `Probe` and `Attachments` (`MemorySigner` for signing) so every outside call is asserted.
