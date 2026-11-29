# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A board of a Pinterest account: `boardId` takes its `id`.
    class PinterestBoard < Internal::Types::Model
      field :id, -> { String }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: false

      field :privacy, -> { String }, optional: false, nullable: true
    end
  end
end
