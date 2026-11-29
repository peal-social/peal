# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The message mentions accounts outside the conversation, which a Mastodon direct status would reach too: take the
    # mentions out. Nothing was sent.
    class MessageMentionsOutsideEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :mentions, -> { Internal::Types::Array[String] }, optional: false, nullable: false
    end
  end
end
