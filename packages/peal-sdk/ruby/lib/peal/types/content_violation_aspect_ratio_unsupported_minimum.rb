# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The narrowest the platform takes, as width over height.
    class ContentViolationAspectRatioUnsupportedMinimum < Internal::Types::Model
      extend Peal::Internal::Types::Union

      member -> { Float }

      member -> { Peal::Types::NonFiniteNumber }
    end
  end
end
