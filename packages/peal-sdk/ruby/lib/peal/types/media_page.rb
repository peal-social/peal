# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A page of the workspace's media, newest first.
    class MediaPage < Internal::Types::Model
      field :items, -> { Internal::Types::Array[Peal::Types::Media] }, optional: false, nullable: false

      field :next_cursor, -> { String }, optional: false, nullable: true, api_name: "nextCursor"
    end
  end
end
