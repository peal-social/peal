# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What the assistant offers, for the person to accept or discard: a `text` that replaces the post's, or `hashtags`
    # to add to it. Nothing of it is saved.
    class Suggestion < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::SuggestionText }, key: "text"

      member -> { Peal::Types::SuggestionHashtags }, key: "hashtags"
    end
  end
end
