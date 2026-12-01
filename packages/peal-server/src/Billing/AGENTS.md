# Billing

The payment provider at run time (`StripePayments.ts`, over
`@distilled.cloud/stripe`), its events turned into the billing model's
commands (`StripeEvents.ts`), and checkout and the portal
(`Checkout.ts`, `BillingRoutes.ts`).

- Run time uses `@distilled.cloud/stripe` directly. Alchemy's Stripe
  bindings need a host binding, call the provider's own address (never the
  mock) and have no meter events. Alchemy's `@alchemy.run/stripe` is for
  deploy time (the catalogue in the Environment stack).
- One attempt per call to the provider (`Retry.none`): the policy that
  calls runs again, under the same key. A meter event's key is
  `<identifier>:<seconds>` of the report, the same on every run.
- Sort what the provider answers in `ProviderOutcome.ts`: a refusal for
  good is the model's rejection with the provider's code; unavailable and
  unknown answers are a defect (`ProviderUnavailable`), so the run is tried
  again. Never record the provider's message.
- Never take a refusal as a subscription's end unless the provider says
  it is gone (`resource_missing`) or, read again, ended
  (`SubscriptionEnd.ts`); anything else fails the run.
- Money goes back only from what is still refundable of an invoice: what
  it took, less its post-payment credit notes, less refunds made outside
  a note (`refundableOf` in `StripeContracts.ts`). A credit's key names
  the subscription and the invoice, so a second request on a contract
  credits nothing more, and `credit` answers what it credited.
- A workspace's erasure closes its customer (`Erasure.ts`,
  `CloseCustomer`): what the provider might still bill ends at once.
- A delivery of the provider's events is verified with its signing secret
  before it is read, and becomes a command under `stripe:<eventId>`.
  Answer 400 for a bad signature or no secret, 200 once handled, ignored
  or unreadable, and 503 only when a command or a read failed, so the
  provider sends it again. Ordering stays the model's, by the event's time.
- Peal's customer is found through `metadata.peal_customer`, which the
  server sets on the provider's customer and subscriptions. No lookup
  table.
- Tests run against `stripe/stripe-mock` at the version the App stack and
  compose run (`test/Billing/support.ts`), and a local fake
  (`test/Billing/fakeProvider.ts`) for what the mock cannot answer. The
  mock refuses a key with a second underscore after `sk_test_`: write
  `sk_test_synthetic…` without one.
