# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The platform asked to slow down, or an allowance of the day is spent. `retryAfterSeconds` is how long it asked to
    # wait, when it said.
    class PlatformRateLimitedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :retry_after_seconds, -> { Integer }, optional: false, nullable: true, api_name: "retryAfterSeconds"
    end
  end
end
