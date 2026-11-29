# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace's members sent `allowed` test events and deliveries again within an hour, the most it may, or the
    # call would send more than are left (a call to send many again is taken whole or not at all): nothing was sent. Try
    # again in `retryAfterSeconds` seconds.
    class TooManyWebhookSendsEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :allowed, -> { Integer }, optional: false, nullable: false

      field :retry_after_seconds, -> { Integer }, optional: false, nullable: false, api_name: "retryAfterSeconds"
    end
  end
end
