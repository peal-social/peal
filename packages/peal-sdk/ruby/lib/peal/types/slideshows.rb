# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The slide video jobs the workspace asked for.
    class Slideshows < Internal::Types::Model
      field :slideshows, -> { Internal::Types::Array[Peal::Types::Slideshow] }, optional: false, nullable: false
    end
  end
end
