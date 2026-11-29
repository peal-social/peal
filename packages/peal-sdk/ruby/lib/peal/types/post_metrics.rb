# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A post's counts on its platform. A count the platform does not tell is null: unknown, never zero.
    class PostMetrics < Internal::Types::Model
      field :clicks, -> { Integer }, optional: false, nullable: true

      field :impressions, -> { Integer }, optional: false, nullable: true

      field :likes, -> { Integer }, optional: false, nullable: false

      field :quotes, -> { Integer }, optional: false, nullable: true

      field :reach, -> { Integer }, optional: false, nullable: true

      field :replies, -> { Integer }, optional: false, nullable: false

      field :reposts, -> { Integer }, optional: false, nullable: false

      field :saves, -> { Integer }, optional: false, nullable: true
    end
  end
end
