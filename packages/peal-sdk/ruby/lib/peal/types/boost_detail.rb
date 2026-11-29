# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A boost with the journal of the requests Peal sent the ad network for it.
    class BoostDetail < Internal::Types::Model
      field :boost, -> { Peal::Types::Boost }, optional: false, nullable: false

      field :steps, -> { Internal::Types::Array[Peal::Types::BoostStep] }, optional: false, nullable: false
    end
  end
end
