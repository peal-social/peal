# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace's billing account used the `allowed` units of `meter` it may use this calendar month (UTC), and used
    # `used`: nothing was counted, nor done. `reason` says the way out: `paymentMethodRequired`, an owner or an admin
    # adds a payment method on the billing page (`billingUrl`), after which what passes the allowance is billed at the
    # rate card's price (the writing assistant on the server's models needs one from the first request);
    # `ceilingReached`, they raise the account's monthly ceiling there; `spendCapReached`, no invoice of the account was
    # paid yet, and what its meters billed since its subscription began would pass the cap until one is, whatever the
    # ceilings: it lifts once the first invoice is paid; `planAllowance`, the workspace's legacy plan includes no more,
    # and moving to per-account pricing there bills what passes it; `paymentFailed`, the subscription's last payment
    # failed: once it goes through (the payment method is updated in the billing page's portal), what passes the
    # allowance is billed again; `notEnabled`, the meter is off for the account. Otherwise it waits for `resetsAt`, the
    # first of next month. Reading, analytics and publishing go on.
    class UsageAllowanceReachedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::UsageAllowanceReachedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :allowed, -> { Integer }, optional: false, nullable: false

      field :billing_url, -> { String }, optional: false, nullable: false, api_name: "billingUrl"

      field :meter, -> { Peal::Types::Meter }, optional: false, nullable: false

      field :reason, -> { Peal::Types::AllowanceReason }, optional: false, nullable: false

      field :resets_at, -> { String }, optional: false, nullable: false, api_name: "resetsAt"

      field :used, -> { Integer }, optional: false, nullable: false
    end
  end
end
