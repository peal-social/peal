# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A paid plan's prices, in cents of `Billing.currency`, excluding VAT.
    class PlanPrice < Internal::Types::Model
      field :month, -> { Integer }, optional: false, nullable: false

      field :year, -> { Integer }, optional: false, nullable: false
    end
  end
end
