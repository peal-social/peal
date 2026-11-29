# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A channel a page's posts go to, and its platform.
    class PostChannel < Internal::Types::Model
      field :channel_id, -> { String }, optional: false, nullable: false, api_name: "channelId"

      field :platform, -> { Peal::Types::Platform }, optional: false, nullable: false
    end
  end
end
