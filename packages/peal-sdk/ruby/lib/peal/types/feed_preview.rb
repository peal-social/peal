# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a preview read at an address: the feed's title and its newest items. Peal keeps none of it.
    class FeedPreview < Internal::Types::Model
      field :items, -> { Internal::Types::Array[Peal::Types::FeedPreviewItem] }, optional: false, nullable: false

      field :title, -> { String }, optional: false, nullable: true
    end
  end
end
