# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The template cannot write posts: it names a placeholder other than `{title}`, `{link}` and `{summary}`, is longer
    # than 1000 characters, would write a post longer than 65,536 characters with each placeholder filled to the most an
    # item gives (a title 300, a link 2048, a summary 280), or is empty. Nothing was saved.
    class FeedTemplateInvalidEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :placeholder, -> { String }, optional: true, nullable: false

      field :reason, -> { Peal::Types::FeedTemplateInvalidEncodedReason }, optional: false, nullable: false
    end
  end
end
