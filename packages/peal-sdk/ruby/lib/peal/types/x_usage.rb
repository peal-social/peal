# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A workspace's use of X's API on a server that bills, which X bills per call and Peal passes through at X's
    # published rates (the rate card's `x.rates`), within the billing account's `x` ceiling: publishing to an X channel
    # always counts, reading its counts only when `reads` is on.
    class XUsage < Internal::Types::Model
      field :reads, -> { Internal::Types::Boolean }, optional: false, nullable: false

      field :set_at, -> { String }, optional: false, nullable: true, api_name: "setAt"
    end
  end
end
