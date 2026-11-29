# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The `Idempotency-Key` already names a boost of the workspace that asked for something else (another post, account,
    # budget or end): nothing was made. The same key with the same request answers the boost it made; a new boost takes
    # a new key.
    class BoostKeyReusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
