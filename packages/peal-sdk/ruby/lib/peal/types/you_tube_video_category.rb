# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A category a YouTube video can be filed under: `categoryId` takes its `id`.
    class YouTubeVideoCategory < Internal::Types::Model
      field :id, -> { String }, optional: false, nullable: false

      field :title, -> { String }, optional: false, nullable: false
    end
  end
end
