# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The location's average rating, as Google gives it for the location as a whole. Null before the first read, or when
    # Google does not say.
    class InboxReviewThreadAverageRating < Internal::Types::Model
      extend Peal::Internal::Types::Union

      member -> { Float }

      member -> { Peal::Types::NonFiniteNumber }
    end
  end
end
