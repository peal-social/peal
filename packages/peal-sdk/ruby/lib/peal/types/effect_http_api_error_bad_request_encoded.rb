# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # BadRequest
    class EffectHttpApiErrorBadRequestEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::EffectHttpApiErrorBadRequestEncodedTag }, optional: false, nullable: false, api_name: "_tag"
    end
  end
end
