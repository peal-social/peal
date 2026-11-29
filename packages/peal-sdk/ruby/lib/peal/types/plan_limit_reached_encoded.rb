# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace's plan (`plan`) allows `allowed` of `limit`, across every workspace of its billing account, and
    # holds `used`: nothing was changed. `planWithRoom` is `payAsYouGo` when a payment method gives room (as for a third
    # connected account on the free tier), which an owner or an admin adds by ordering on the billing page
    # (`billingUrl`); it is null when no plan holds that much. Removing some makes room too. A workspace holding more
    # than its plan allows, as after a subscription ended, adds nothing until it is back within it.
    class PlanLimitReachedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::PlanLimitReachedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :allowed, -> { Integer }, optional: false, nullable: false

      field :billing_url, -> { String }, optional: false, nullable: false, api_name: "billingUrl"

      field :limit, -> { Peal::Types::PlanLimit }, optional: false, nullable: false

      field :plan, -> { Peal::Types::Plan }, optional: false, nullable: false

      field :plan_with_room, -> { Peal::Types::PaidPlan }, optional: false, nullable: true, api_name: "planWithRoom"

      field :used, -> { Integer }, optional: false, nullable: false
    end
  end
end
