# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A message to this conversation is on its way, or may have gone out: settle it before writing another, so the same
    # message never goes twice.
    class MessagePendingEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :message_id, -> { String }, optional: false, nullable: false, api_name: "messageId"
    end
  end
end
