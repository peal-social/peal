# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A tag's name and colour, as a member writes them.
    class TagDetails < Internal::Types::Model
      field :colour, -> { Peal::Types::TagColour }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: false
    end
  end
end
