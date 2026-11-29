# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has not connected this provider: connect it first (`PUT /api/v1/assistant/providers/{provider}`).
    # Nothing was changed.
    class AiProviderNotConnectedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
