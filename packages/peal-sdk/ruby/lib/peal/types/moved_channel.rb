# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A channel moved, and what it left behind.
    class MovedChannel < Internal::Types::Model
      field :channel, -> { Peal::Types::Channel }, optional: false, nullable: false

      field :posts_left, -> { Integer }, optional: false, nullable: false, api_name: "postsLeft"
    end
  end
end
