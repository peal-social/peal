# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A page of the workspace's feeds, oldest first.
    class FeedPage < Internal::Types::Model
      field :items, -> { Internal::Types::Array[Peal::Types::Feed] }, optional: false, nullable: false

      field :next_cursor, -> { String }, optional: false, nullable: true, api_name: "nextCursor"
    end
  end
end
