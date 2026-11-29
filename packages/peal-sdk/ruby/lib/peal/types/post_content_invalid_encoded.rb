# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post's content breaks the rules of its channels' platforms: `violations` says how, channel by channel, for its
    # images and videos, media by media, and for its options on a channel, option by option (`field`).
    class PostContentInvalidEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::PostContentInvalidEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :violations, -> { Internal::Types::Array[Peal::Types::ContentViolation] }, optional: false, nullable: false
    end
  end
end
