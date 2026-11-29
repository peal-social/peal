# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # How long the audio lasts, in seconds, or null when the provider does not say.
    class TranscriptDurationSeconds < Internal::Types::Model
      extend Peal::Internal::Types::Union

      member -> { Float }

      member -> { Peal::Types::NonFiniteNumber }
    end
  end
end
