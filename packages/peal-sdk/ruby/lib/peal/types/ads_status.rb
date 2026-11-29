# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What this server offers of ads, and on which networks.
    class AdsStatus < Internal::Types::Model
      field :mode, -> { Peal::Types::AdsMode }, optional: false, nullable: false

      field :networks, -> { Internal::Types::Array[Peal::Types::AdNetwork] }, optional: false, nullable: false
    end
  end
end
