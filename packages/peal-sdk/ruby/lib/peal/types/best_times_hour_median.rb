# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The median of what each of those posts was given: likes, reposts, replies and quotes together, those the platform
    # gives. Null under 3 posts in the hour, or when the range has too few posts to rank (`enough` false).
    class BestTimesHourMedian < Internal::Types::Model
      extend Peal::Internal::Types::Union

      member -> { Float }

      member -> { Peal::Types::NonFiniteNumber }
    end
  end
end
