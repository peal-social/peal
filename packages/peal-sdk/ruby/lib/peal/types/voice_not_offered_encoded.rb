# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A `voice` was named, but the provider chosen for voice-overs takes none (`voices` null in its `speech` offer of
    # `peal-contract/ai-providers`): leave it out. Nothing was asked or counted.
    class VoiceNotOfferedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
