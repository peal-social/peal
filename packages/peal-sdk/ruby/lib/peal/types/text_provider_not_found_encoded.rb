# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has no text provider of its own to test: set one first (`PUT /api/v1/assistant/text-provider`).
    class TextProviderNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
