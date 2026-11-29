# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The provider does not offer this use, as Peal's catalogue of providers lists them (`peal-contract/ai-providers`):
    # images, for one, come from OpenAI, Google Gemini, xAI, Together AI, fal or an endpoint of the OpenAI images API
    # only, and ElevenLabs and fal write no text. Nothing was changed.
    class AiCapabilityNotOfferedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
