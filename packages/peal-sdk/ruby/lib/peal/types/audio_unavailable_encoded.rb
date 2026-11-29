# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace makes no voice-over (`capability` `speech`) or no transcript (`transcription`): no provider and
    # model are chosen for it (`notSet`: `PUT .../assistant/models/{capability}`), or the chosen provider's key can no
    # longer be read (`keyUnreadable`: connect the provider again with its key). Nothing was asked or counted.
    class AudioUnavailableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::AudioUnavailableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :capability, -> { Peal::Types::AudioUnavailableEncodedCapability }, optional: false, nullable: false

      field :reason, -> { Peal::Types::AudioUnavailableEncodedReason }, optional: false, nullable: false
    end
  end
end
