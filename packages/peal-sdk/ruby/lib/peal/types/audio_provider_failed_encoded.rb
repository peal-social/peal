# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The provider the workspace chose for voice-overs (`capability` `speech`) or transcripts (`transcription`) gave
    # none, for `reason`. The request still counts toward the day's allowance, as the provider may have billed it.
    # Nothing was kept.
    class AudioProviderFailedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::AudioProviderFailedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :capability, -> { Peal::Types::AudioProviderFailedEncodedCapability }, optional: false, nullable: false

      field :reason, -> { Peal::Types::AudioFailureReason }, optional: false, nullable: false
    end
  end
end
