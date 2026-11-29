# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a platform takes of a post's text. A count that is null is one Peal does not check, and the platform may
    # still refuse the post.
    class TextCapabilities < Internal::Types::Model
      field :forbidden_characters, -> { Internal::Types::Array[String] }, optional: false, nullable: false, api_name: "forbiddenCharacters"

      field :limits, -> { Internal::Types::Array[Peal::Types::TextLimit] }, optional: false, nullable: false

      field :limits_with_media, -> { Internal::Types::Array[Peal::Types::TextLimit] }, optional: true, nullable: false, api_name: "limitsWithMedia"

      field :max_hashtags, -> { Integer }, optional: false, nullable: true, api_name: "maxHashtags"

      field :max_links, -> { Integer }, optional: false, nullable: true, api_name: "maxLinks"

      field :max_mentions, -> { Integer }, optional: false, nullable: true, api_name: "maxMentions"
    end
  end
end
