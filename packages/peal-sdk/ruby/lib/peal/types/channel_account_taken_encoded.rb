# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace the channel is moved to has a channel of the same account already (`channelId`), or is the workspace
    # it is in. Nothing was moved.
    class ChannelAccountTakenEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :channel_id, -> { String }, optional: false, nullable: false, api_name: "channelId"
    end
  end
end
