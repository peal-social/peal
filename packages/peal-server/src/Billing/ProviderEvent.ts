import * as Schema from "effect/Schema";

// What the server reads of the payment provider's events, and nothing more:
// each schema keeps the fields a command needs, so a field the provider
// adds or drops elsewhere changes nothing here.

/** An id the provider gives either alone or expanded into its object. */
const Ref = Schema.Union([Schema.NonEmptyString, Schema.Struct({ id: Schema.NonEmptyString })]);

/** The id of a {@link Ref}. */
export const idOf = (ref: typeof Ref.Type): string => (typeof ref === "string" ? ref : ref.id);

const Metadata = Schema.Record(Schema.String, Schema.String).pipe(
  Schema.NullOr,
  Schema.optionalKey,
);

/** A subscription, as `customer.subscription.*` carries it. */
export const SubscriptionObject = Schema.Struct({
  id: Schema.NonEmptyString,
  customer: Ref,
  status: Schema.String,
  start_date: Schema.Int.pipe(Schema.NullOr, Schema.optionalKey),
  metadata: Metadata,
  items: Schema.Struct({
    data: Schema.Array(
      Schema.Struct({
        price: Schema.Struct({ lookup_key: Schema.String.pipe(Schema.NullOr, Schema.optionalKey) }),
      }),
    ),
  }),
});

/** An invoice, as `invoice.paid` and `invoice.payment_failed` carry it. */
export const InvoiceObject = Schema.Struct({
  id: Schema.NonEmptyString,
  customer: Ref,
  total: Schema.Int,
  amount_paid: Schema.Int.pipe(Schema.NullOr, Schema.optionalKey),
  amount_due: Schema.Int.pipe(Schema.NullOr, Schema.optionalKey),
  tax: Schema.Int.pipe(Schema.NullOr, Schema.optionalKey),
  currency: Schema.NonEmptyString.pipe(Schema.NullOr, Schema.optionalKey),
  attempt_count: Schema.Int.pipe(Schema.NullOr, Schema.optionalKey),
  parent: Schema.Struct({
    subscription_details: Schema.Struct({ metadata: Metadata }).pipe(
      Schema.NullOr,
      Schema.optionalKey,
    ),
  }).pipe(Schema.NullOr, Schema.optionalKey),
});

/** A charge, as `charge.refunded` carries it. */
export const ChargeRefundedObject = Schema.Struct({
  id: Schema.NonEmptyString,
  customer: Ref.pipe(Schema.NullOr, Schema.optionalKey),
  amount_refunded: Schema.Int,
  currency: Schema.NonEmptyString,
  metadata: Metadata,
});

/** A refund, as `refund.failed` carries it. */
export const RefundObject = Schema.Struct({
  id: Schema.NonEmptyString,
  amount: Schema.Int,
  currency: Schema.NonEmptyString,
  failure_reason: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});

/** A customer, read back for the metadata that names Peal's customer. */
export const CustomerObject = Schema.Struct({ metadata: Metadata });

/** A checkout session, as `checkout.session.completed` carries it. */
export const CheckoutSessionObject = Schema.Struct({
  id: Schema.NonEmptyString,
  mode: Schema.String,
  customer: Ref.pipe(Schema.NullOr, Schema.optionalKey),
  setup_intent: Ref.pipe(Schema.NullOr, Schema.optionalKey),
  metadata: Metadata,
});

/** A setup intent, read back for the saved payment method id. */
export const SetupIntentObject = Schema.Struct({
  id: Schema.NonEmptyString,
  payment_method: Ref.pipe(Schema.NullOr, Schema.optionalKey),
});

/** A snapshot event: its id, type, time and object. */
export const SnapshotEvent = Schema.Struct({
  id: Schema.NonEmptyString,
  type: Schema.String,
  created: Schema.Int,
  data: Schema.Struct({ object: Schema.Unknown }),
});

/** A thin event's notification: its id and type alone. */
export const ThinNotification = Schema.Struct({ id: Schema.NonEmptyString, type: Schema.String });

/** What a meter's error report says, fetched in full: each error's code and the identifiers it sampled. */
export const MeterErrorReport = Schema.Struct({
  data: Schema.Struct({
    reason: Schema.Struct({
      error_types: Schema.Array(
        Schema.Struct({
          code: Schema.String,
          error_count: Schema.optionalKey(Schema.Int),
          sample_errors: Schema.Struct({
            request: Schema.optionalKey(
              Schema.Struct({ identifier: Schema.optionalKey(Schema.String) }),
            ),
          }).pipe(Schema.Array, Schema.optionalKey),
        }),
      ),
    }),
  }),
});

/** The metadata key, on the provider's customer and on each subscription, that names Peal's customer. */
export const customerKey = "peal_customer";
