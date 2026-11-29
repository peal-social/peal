# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A text a recycling rule's post says in place of the source's: it replaces the first part's text and the texts by
    # channel.
    class RecyclingVariant < Internal::Types::Model
      field :overrides, -> { Internal::Types::Array[Peal::Types::TextOverride] }, optional: true, nullable: false

      field :text, -> { String }, optional: false, nullable: false
    end
  end
end
