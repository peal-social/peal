# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The latest counts of a range's posts, added up. Quotes, impressions, clicks, reach and saves are null when no post
    # had any: unknown, never zero. Engagement is likes, reposts, replies and quotes together.
    class DashboardTotals < Internal::Types::Model
      field :clicks, -> { Integer }, optional: false, nullable: true

      field :engagement, -> { Integer }, optional: false, nullable: false

      field :impressions, -> { Integer }, optional: false, nullable: true

      field :likes, -> { Integer }, optional: false, nullable: false

      field :posts, -> { Integer }, optional: false, nullable: false

      field :quotes, -> { Integer }, optional: false, nullable: true

      field :reach, -> { Integer }, optional: false, nullable: true

      field :replies, -> { Integer }, optional: false, nullable: false

      field :reposts, -> { Integer }, optional: false, nullable: false

      field :saves, -> { Integer }, optional: false, nullable: true
    end
  end
end
