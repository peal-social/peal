# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The language model gave no answer the assistant can offer (`reason`). Trying again may work, unless the provider
    # declined the text.
    class AssistantFailedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::AssistantFailedEncodedReason }, optional: false, nullable: false
    end
  end
end
