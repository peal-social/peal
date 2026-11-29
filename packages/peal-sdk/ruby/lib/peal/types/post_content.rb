# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a post says: its first part (text, media and the text it has instead on some channels), which is all of most
    # posts, then the parts that follow it and a poll, if any.
    class PostContent < Internal::Types::Model
      field :follow_ups, -> { Internal::Types::Array[Peal::Types::PostPart] }, optional: true, nullable: false, api_name: "followUps"

      field :media, -> { Internal::Types::Array[Peal::Types::MediaAttachment] }, optional: false, nullable: false

      field :overrides, -> { Internal::Types::Array[Peal::Types::TextOverride] }, optional: false, nullable: false

      field :poll, -> { Peal::Types::Poll }, optional: true, nullable: true

      field :text, -> { String }, optional: false, nullable: false
    end
  end
end
