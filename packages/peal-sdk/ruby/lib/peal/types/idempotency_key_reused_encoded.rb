# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The `Idempotency-Key` was sent before, within the last 24 hours, with another request: nothing was made. Send a
    # new request under a new key.
    class IdempotencyKeyReusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
