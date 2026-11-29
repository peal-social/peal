# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a range's posts gained on one of its days: likes, reposts, replies and quotes. A count can go down, when
    # people take a like back.
    class EngagementDay < Internal::Types::Model
      field :date, -> { String }, optional: false, nullable: false

      field :likes, -> { Integer }, optional: false, nullable: false

      field :quotes, -> { Integer }, optional: false, nullable: false

      field :replies, -> { Integer }, optional: false, nullable: false

      field :reposts, -> { Integer }, optional: false, nullable: false
    end
  end
end
