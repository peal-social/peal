# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # When a new post goes out: `now`, `at` an instant, or on the next free slot of a `queue`. It keeps the IANA time
    # zone it was chosen in: for `queue`, the queue's own.
    class PostTiming < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::PostTimingNow }, key: "now"

      member -> { Peal::Types::PostTimingAt }, key: "at"

      member -> { Peal::Types::PostTimingQueue }, key: "queue"
    end
  end
end
