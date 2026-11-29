# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What the source post would say with some of the text variants breaks the rules of its channels' platforms:
    # `variants` names each by its place, from 1, with every violation, as scheduling the post would answer them.
    # Nothing was saved.
    class RecyclingVariantsInvalidEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :variants, -> { Internal::Types::Array[Peal::Types::RecyclingVariantsInvalidEncodedVariantsItem] }, optional: false, nullable: false
    end
  end
end
