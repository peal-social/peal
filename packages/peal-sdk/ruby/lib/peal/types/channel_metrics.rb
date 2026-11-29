# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The latest counts of a range's posts on one channel, added up.
    class ChannelMetrics < Internal::Types::Model
      field :impressions, -> { Integer }, optional: false, nullable: true

      field :likes, -> { Integer }, optional: false, nullable: false

      field :posts, -> { Integer }, optional: false, nullable: false

      field :quotes, -> { Integer }, optional: false, nullable: true

      field :replies, -> { Integer }, optional: false, nullable: false

      field :reposts, -> { Integer }, optional: false, nullable: false

      field :channel_id, -> { String }, optional: false, nullable: false, api_name: "channelId"
    end
  end
end
