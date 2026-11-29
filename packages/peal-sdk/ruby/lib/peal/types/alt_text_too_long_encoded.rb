# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The media's description (its alt text) is longer than Peal keeps: `maxLength` says how long it may be. Nothing was
    # saved.
    class AltTextTooLongEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::AltTextTooLongEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :max_length, -> { Integer }, optional: false, nullable: false, api_name: "maxLength"
    end
  end
end
