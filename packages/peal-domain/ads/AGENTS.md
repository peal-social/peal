# Ads

This model spends a customer's money. Change it stories-first, and never weaken
a rule below to make a test pass: a mistake here is a boost placed twice or a
ceiling exceeded.

- **Ceiling and commitments share one instance** (`Ceiling`, keyed `meta:<id>`),
  and boosts are decided with it (`Booking`): the boost and its commitment
  commit together or not at all. Never record `SpendCommitted` outside a
  decision reading `Ceiling` (`Ceiling.NothingIsAddedPastTheCeiling`,
  `RequestBoost.NeverPastTheCeiling`).
- A boost counts whole in every calendar month of the account's time zone its
  run touches. Lifetime commits its amount; daily commits 175% per day, capped
  at 7 days/week (Sunday–Saturday). Every state except `Failed` counts; a
  boost's commitment only ever goes down (`CommittedOnlyGoesDown`,
  `CommitmentsOnlyGoDown`).
- Money is an integer in the account's minor units with its currency. Never add,
  compare or convert across currencies (`CurrencyMismatch`).
- Peal never raises a ceiling on its own. Lowering is always allowed; stopping
  spending is refused while a boost is requested, active or unconfirmed, and
  disconnecting while one is paused too.
- When billing is active, each running ad (active or in review on sweep) is
  metered once per month on `managedAds` (`managedAds:<adAccountId>:<ad>@<YYYY-MM>`).
  Boosts are refused (`LimitReached`) while the meter is paused (`Metering`
  provides `CurrentAllowance` from billing's `Room`), reserving nothing.
- A call landing after a boost ends (completed, stopped, failed) records
  `CallEnded` only; late pauses/resumes never move a closed boost or commitment.
- Ads are off unless the operator enables a network to read or spend (`Mode`
  from `Operator` middleware, re-read from `Settings` before the spending step).
  Google Ads never spends (`traits`).
- **Placement (`Placement` saga):** record `StartCall` (`StartSpending` for the
  spending step) before leaving and `EndCall` when it ends. A started-but-unended
  call is looked up, never resent as-is. Objects are created paused and enabled
  innermost-out; `activateCampaign` is decided against the current ceiling
  (`Activation`). An unsettled lost answer leaves the boost `Unconfirmed`
  (counted, never touched again by Peal; a person must stop it). Every network
  call goes through `Gate`.
- **No PII or secrets in history:** network calls carry IDs only (no amount,
  audience or token in saga history); adapters read details from the `Placing`
  view. Never store network error messages, only codes.
- Network facts live in `Insights` (never events); listing counters in `ListingPace`.
- Persisted names (events, commands, sagas, steps, failure reasons, statuses)
  are add-only: never rename.
- Every rule has a story in `test/`. Ceiling rules are also proved
  (`test/Ceiling.prove.test.ts`, ~1 min) on `Ceiling` (`AdjustCommitment`,
  `Authorization`, `Revocation`, `Disconnection`) and `test/Ceiling.ledger.ts`
  (`Booking`'s `admit`, `Activation`'s `closing`). Change ceiling arithmetic
  only in `Ceiling/Admission.ts` and `Ceiling/CeilingFold.ts`, never inline, so
  proofs cover what runs. Commitments are a list, so proofs cover up to two.
