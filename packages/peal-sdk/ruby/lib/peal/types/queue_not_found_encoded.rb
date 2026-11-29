# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has no queue with this id, or of this name where a request names one; or, where a post is added to
    # its default queue, the workspace has no default queue.
    class QueueNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
