# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What analytics read of a post, channel by channel.
    class PostAnalytics < Internal::Types::Model
      field :post_id, -> { String }, optional: false, nullable: false, api_name: "postId"

      field :targets, -> { Internal::Types::Array[Peal::Types::TargetMetrics] }, optional: false, nullable: false
    end
  end
end
