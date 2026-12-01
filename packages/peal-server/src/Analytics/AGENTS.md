# Analytics

The analytics model's stores, readers and export.

- A reading is saved only into a row the model's ledger already wrote
  (`savePost`, `saveSocialAccount`): a post erased or untracked during a
  refresh keeps nothing. Never make the store insert a missing row. The
  model's deadline policies wait for the ledger before they arm the first
  refresh; a change there keeps that order, which `test/Analytics.test.ts`
  proves on a post and an account tracked on their own slot.
- A read a platform bills (X) is claimed before the call, through
  `UsageLive.ts` and `ReadClaims.ts` (billing's meter where the server
  bills, `X_ANALYTICS_DAILY_READS` otherwise), and given back only while
  it is held. A claim made again the same day reads `fresh: false` and is
  not counted twice.
