# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A workspace's billing. On a server that bills, a workspace is on the free tier (`free`, no payment method) or on
    # per-account pricing (`payAsYouGo`: each account past the free ones and each use past its allowance billed monthly
    # at the rate card's prices); a subscription to a plan priced by tiers of channels keeps its plan until it ends. A
    # workspace whose billing account another of its workspaces bills shares that account's plan and reads its pool and
    # limits, but none of its money or contract. `account.billingWorkspaceId` names the workspace that bills.
    class Billing < Internal::Types::Model
      field :account, -> { Peal::Types::BillingAccount }, optional: true, nullable: false

      field :accounts, -> { Peal::Types::BillingAccountsUsage }, optional: false, nullable: false

      field :allowances, -> { Peal::Types::PlanAllowances }, optional: false, nullable: false

      field :currency, -> { String }, optional: false, nullable: false

      field :enabled, -> { Internal::Types::Boolean }, optional: false, nullable: false

      field :estimate, -> { Peal::Types::Money }, optional: false, nullable: true

      field :meters, -> { Internal::Types::Array[Peal::Types::BillingMeter] }, optional: false, nullable: true

      field :payment_failed, -> { Internal::Types::Boolean }, optional: true, nullable: false, api_name: "paymentFailed"

      field :payment_method, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "paymentMethod"

      field :plan, -> { Peal::Types::Plan }, optional: false, nullable: true

      field :plans, -> { Internal::Types::Array[Peal::Types::PlanOffer] }, optional: false, nullable: false

      field :rate_card, -> { Peal::Types::RateCard }, optional: false, nullable: true, api_name: "rateCard"

      field :subscription, -> { Peal::Types::BillingSubscription }, optional: false, nullable: true

      field :trial, -> { Peal::Types::TrialOffer }, optional: false, nullable: true

      field :upcoming_invoice, -> { Peal::Types::Money }, optional: false, nullable: true, api_name: "upcomingInvoice"

      field :usage, -> { Peal::Types::Usage }, optional: false, nullable: false

      field :vat_rate, -> { Integer }, optional: false, nullable: false, api_name: "vatRate"

      field :withdrawable_until, -> { String }, optional: false, nullable: true, api_name: "withdrawableUntil"

      field :x, -> { Peal::Types::XUsage }, optional: true, nullable: true
    end
  end
end
