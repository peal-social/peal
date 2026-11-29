# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The chat was not connected; `reason` says why. Nothing was saved.
    class ChatNotConnectedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::ChatNotConnectedReason }, optional: false, nullable: false
    end
  end
end
