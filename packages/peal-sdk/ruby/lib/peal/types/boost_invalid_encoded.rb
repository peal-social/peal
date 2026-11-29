# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The boost breaks Peal's own rules, which are checked before anything is reserved or sent: `violations` lists every
    # one at once.
    class BoostInvalidEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :violations, -> { Internal::Types::Array[Peal::Types::BoostViolation] }, optional: false, nullable: false
    end
  end
end
