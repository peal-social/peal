# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # How long the video lasts, in seconds: the slides' length in all, or, for an edit, the latest end of its clips.
    class SlideshowDurationSeconds < Internal::Types::Model
      extend Peal::Internal::Types::Union

      member -> { Float }

      member -> { Peal::Types::NonFiniteNumber }
    end
  end
end
