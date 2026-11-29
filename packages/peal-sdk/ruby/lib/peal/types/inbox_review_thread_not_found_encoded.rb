# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has no such location's reviews.
    class InboxReviewThreadNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
