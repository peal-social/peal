# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A limit on a post's text: at most `maximum`, counted in `unit`.
    class TextLimit < Internal::Types::Model
      field :maximum, -> { Integer }, optional: false, nullable: false

      field :unit, -> { Peal::Types::TextUnit }, optional: false, nullable: false
    end
  end
end
