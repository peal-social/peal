# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace asked for no video with this id, or it was deleted with its workspace.
    class VideoGenerationNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
