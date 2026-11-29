# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The lookup refused its input: a field it does not take, or a value outside what the lookup's description allows.
    class LookupInputInvalidEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::LookupInputInvalidEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
