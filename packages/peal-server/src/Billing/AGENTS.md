# Billing

Runtime Stripe integration (`StripePayments.ts`, `StripeEvents.ts`,
`Checkout.ts`, `BillingRoutes.ts`).

- Runtime uses `@distilled.cloud/stripe` directly (Alchemy's bindings require a
  host binding, cannot target `stripe-mock` and lack meter events).
  `@alchemy.run/stripe` is for deploy-time catalogue management in the
  Environment stack only.
- Send one attempt per provider call (`Retry.none`) with idempotency keys so
  policy retries are safe; meter event keys use `<identifier>:<seconds>`.
- Classify responses in `ProviderOutcome.ts`: permanent refusals become model
  rejections carrying only the provider's code; unavailable/unknown responses
  fail as `ProviderUnavailable` defects for retry. Never record provider
  messages.
- Treat a subscription as ended only on `resource_missing` or after re-reading
  it as ended (`SubscriptionEnd.ts`); fail the run on any other refusal.
- Refundable credit (`refundableOf` in `StripeContracts.ts`) is invoice paid
  amount minus post-payment credit notes minus out-of-note refunds. Credit keys
  name the subscription and invoice so retries credit nothing extra, and
  `credit` returns the credited amount.
- Workspace erasure closes the Stripe customer immediately (`Erasure.ts`,
  `CloseCustomer`).
- Webhooks verify the signing secret before parsing and dispatch
  `stripe:<eventId>`: return 400 on bad signature or missing secret, 200 when
  handled/ignored/unreadable, and 503 only when a command or read fails. Event
  ordering belongs to the model by event timestamp.
- Resolve Peal customers via `metadata.peal_customer` on Stripe customers and
  subscriptions—no lookup table.
- Tests use `stripe/stripe-mock` pinned to the App stack/compose version
  (`test/Billing/support.ts`) plus `test/Billing/fakeProvider.ts`.
  `stripe-mock` rejects keys with a second underscore after `sk_test_`: use
  `sk_test_synthetic…` without one.
