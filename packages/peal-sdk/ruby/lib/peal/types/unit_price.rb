# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A unit price: `cents` for every `per` units.
    class UnitPrice < Internal::Types::Model
      field :cents, -> { Integer }, optional: false, nullable: false

      field :per, -> { Integer }, optional: false, nullable: false
    end
  end
end
