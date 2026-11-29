# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The trial a workspace could start once, without a payment method. No new trial is offered: the free accounts
    # replace it.
    class TrialOffer < Internal::Types::Model
      field :available, -> { Internal::Types::Boolean }, optional: false, nullable: false

      field :days, -> { Integer }, optional: false, nullable: false

      field :plan, -> { Peal::Types::PaidPlan }, optional: false, nullable: false
    end
  end
end
