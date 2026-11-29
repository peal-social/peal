# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has no such review: it may have gone from the platform, or past the time Peal keeps one.
    class InboxReviewNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
