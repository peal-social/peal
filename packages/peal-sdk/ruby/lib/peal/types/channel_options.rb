# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The options a post is given on one of its channels.
    class ChannelOptions < Internal::Types::Model
      field :channel_id, -> { String }, optional: false, nullable: false, api_name: "channelId"

      field :options, -> { Peal::Types::TargetOptions }, optional: false, nullable: false
    end
  end
end
