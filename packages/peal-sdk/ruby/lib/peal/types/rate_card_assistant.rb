# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # How the writing assistant's prices are made: its cost, plus a margin.
    class RateCardAssistant < Internal::Types::Model
      field :margin, -> { Integer }, optional: false, nullable: false
    end
  end
end
