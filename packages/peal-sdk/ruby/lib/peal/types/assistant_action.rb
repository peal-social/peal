# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What the assistant does with the text. `rewrite`: the same post in another `tone`. `shorten`: the post cut down to
    # fit `platform`'s limits. `translate`: the post in another `language`. `hashtags`: hashtags that suit the post, to
    # add to it. `write`: a first post from a subject, which the request's `text` gives in the person's words,
    # optionally in a `tone`, in a `language` and within the limits of a `platform`.
    class AssistantAction < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::AssistantActionRewrite }, key: "rewrite"

      member -> { Peal::Types::AssistantActionShorten }, key: "shorten"

      member -> { Peal::Types::AssistantActionTranslate }, key: "translate"

      member -> { Peal::Types::AssistantActionHashtags }, key: "hashtags"

      member -> { Peal::Types::AssistantActionWrite }, key: "write"
    end
  end
end
