# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # How long a recycling rule waits from one post to the next. Each post is due at the same wall-clock time as the
    # source, in its time zone; a month shorter than the source's day takes its last day.
    class RecyclingInterval < Internal::Types::Model
      field :count, -> { Integer }, optional: false, nullable: false

      field :unit, -> { Peal::Types::RecyclingUnit }, optional: false, nullable: false
    end
  end
end
