# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Some channels asked for are not connected to the workspace: `channelIds` lists them.
    class UnknownChannelsEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::UnknownChannelsEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :channel_ids, -> { Internal::Types::Array[String] }, optional: false, nullable: false, api_name: "channelIds"
    end
  end
end
