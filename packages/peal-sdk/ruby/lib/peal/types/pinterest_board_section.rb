# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A section of a Pinterest board: `boardSectionId` takes its `id`.
    class PinterestBoardSection < Internal::Types::Model
      field :id, -> { String }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: false
    end
  end
end
