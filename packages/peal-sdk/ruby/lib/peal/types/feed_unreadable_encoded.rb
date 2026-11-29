# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Peal read the address and could not take what it gave as a feed: `reason` says why. Nothing was kept.
    class FeedUnreadableEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::FeedUnreadableEncodedReason }, optional: false, nullable: false
    end
  end
end
