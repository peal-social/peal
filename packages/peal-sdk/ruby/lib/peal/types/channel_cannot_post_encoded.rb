# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The channel cannot post now: it is turned off (`disabled`), or its account must be reconnected (`reconnect`).
    class ChannelCannotPostEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::ChannelCannotPostEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::ChannelCannotPostEncodedReason }, optional: false, nullable: false
    end
  end
end
