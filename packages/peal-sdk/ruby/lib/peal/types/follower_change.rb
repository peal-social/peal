# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Followers over a range: how many at its end, and how many more than at its start. `gained` counts from the first
    # day Peal read the account when that is within the range, as Peal keeps followers from the day a channel is
    # connected.
    class FollowerChange < Internal::Types::Model
      field :current, -> { Integer }, optional: false, nullable: true

      field :gained, -> { Integer }, optional: false, nullable: true
    end
  end
end
