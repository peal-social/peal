# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A label a workspace files its posts under. Tags stay inside Peal: nothing of a tag goes out with a post.
    class Tag < Internal::Types::Model
      field :colour, -> { Peal::Types::TagColour }, optional: false, nullable: false

      field :created_at, -> { String }, optional: false, nullable: false, api_name: "createdAt"

      field :id, -> { String }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: false
    end
  end
end
