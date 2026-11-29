# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace's members had Peal read 30 addresses within the hour, the most it may (adding a feed, changing its
    # address, resuming one and previewing one each read it): nothing was read. Try again in `retryAfterSeconds`
    # seconds.
    class FeedReadsLimitedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :retry_after_seconds, -> { Integer }, optional: false, nullable: false, api_name: "retryAfterSeconds"
    end
  end
end
