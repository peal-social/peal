# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A part of a post that follows its first. On a platform with threads it goes out as a reply to the part before it;
    # on one that takes comments, as a comment under the post (`followUps` in the platform's capabilities).
    class PostPart < Internal::Types::Model
      field :delay_seconds, -> { Integer }, optional: false, nullable: false, api_name: "delaySeconds"

      field :media, -> { Internal::Types::Array[Peal::Types::MediaAttachment] }, optional: false, nullable: false

      field :overrides, -> { Internal::Types::Array[Peal::Types::TextOverride] }, optional: false, nullable: false

      field :text, -> { String }, optional: false, nullable: false
    end
  end
end
