# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # How many of something a post holds, and the most its platform takes.
    class LimitedCount < Internal::Types::Model
      field :count, -> { Integer }, optional: false, nullable: false

      field :maximum, -> { Integer }, optional: false, nullable: true
    end
  end
end
