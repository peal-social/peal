# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace already has a video queued or being made (`generationId`): one is made at a time. Nothing was asked
    # or counted; ask again once it has ended.
    class VideoBusyEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :generation_id, -> { String }, optional: false, nullable: false, api_name: "generationId"
    end
  end
end
