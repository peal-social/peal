# Ads

This model spends a customer's money. Change it stories first, and never
weaken a rule below to make something pass. A mistake here is a boost
placed twice or a ceiling passed.

- **The ceiling and what is committed against it are one instance**
  (`Ceiling`, keyed by the account at its network, `meta:<id>`), and a boost
  is decided with it (`Booking`): the boost and its commitment are recorded
  together or not at all, so two boosts can never both pass a ceiling only
  one fits. Never add a path that records a `SpendCommitted` outside a
  decision that reads the `Ceiling`. The rule is stated as
  `Ceiling.NothingIsAddedPastTheCeiling` and `RequestBoost.NeverPastTheCeiling`.
- A boost counts whole in every calendar month of the account's time zone
  its run touches. A lifetime budget commits its amount; a daily one 175% of
  each day, never more than 7 days a week (Sunday to Saturday). Every state
  but `Failed` counts; what a boost commits only ever goes down
  (`CommittedOnlyGoesDown`, `CommitmentsOnlyGoDown`).
- Money is an integer in the account's minor units, with its currency. Two
  currencies are never added, compared or converted: `CurrencyMismatch`.
- Peal never raises a ceiling on its own. A ceiling may always be lowered;
  stopping spending is refused while a boost is requested, active or
  unconfirmed, and disconnecting while one is paused too.
- Where the server bills, each ad running on an account (a campaign seen
  active or in review by the sweep) is counted on billing's `managedAds`
  meter once a month, under `managedAds:<adAccountId>:<ad>@<YYYY-MM>`, and
  a boost is refused (`LimitReached`) while billing says the meter is
  paused (`Metering` provides `CurrentAllowance`, from billing's `Room`).
  Nothing is reserved for a refused boost.
- A call that lands once the boost is over (completed, stopped, failed)
  records its `CallEnded` alone: a late pause or resume never moves a
  closed boost or its commitment.
- Ads are off unless the operator turns a network on to read or to spend
  (`Mode`, provided by the `Operator` middleware and read again from
  `Settings` before the step that spends). Google Ads never spends
  (`traits`).
- Placement (`Placement` saga): every request is recorded before it leaves
  (`StartCall`, or `StartSpending` for the one that spends) and when it
  ends (`EndCall`). A call found recorded and never ended is looked up, never
  sent again as it was. Objects are made paused and turned on from the
  innermost out; `activateCampaign` is decided with the ceiling as it is
  then (`Activation`). A lost answer on it that the network cannot settle
  leaves the boost `Unconfirmed`: counted, never touched again by Peal, for
  a person to stop. Every network call goes through the `Gate`.
- Network calls carry ids only: no amount, audience or token in a saga's
  history. The adapter reads what to make from the `Placing` view. A
  network's error message is never kept, only its code.
- Facts read from the networks are in the `Insights` store, never events.
  Listing counters are in `ListingPace`.
- Event, command and saga names, steps, failure reasons and statuses are
  persisted: add, never rename.
- Every rule has a story in `test/`. The ceiling's rules are also proved
  (`test/Ceiling.prove.test.ts`, about a minute): on `Ceiling` through
  `AdjustCommitment`, `Authorization`, `Revocation` and `Disconnection`, and
  on `test/Ceiling.ledger.ts`, the ceiling with `Booking`'s step on it
  (`admit`) and `Activation`'s (`closing`). Change the ceiling's arithmetic
  in `Ceiling/Admission.ts` and `Ceiling/CeilingFold.ts`, never inline in a
  decision, so the proof keeps reading what runs. The commitments are a
  list, so "proved" means for every state with up to two of them.
