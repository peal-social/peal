# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a part of a post has on one of its channels instead of its own: its text there and, when `media` is given,
    # the files it shows there. Each channel is checked on the media it receives.
    class TextOverride < Internal::Types::Model
      field :channel_id, -> { String }, optional: false, nullable: false, api_name: "channelId"

      field :media, -> { Internal::Types::Array[Peal::Types::MediaAttachment] }, optional: true, nullable: false

      field :text, -> { String }, optional: false, nullable: false
    end
  end
end
