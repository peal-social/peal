# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post has as many working review links as it may: revoke one first. `limit` is how many.
    class TooManyReviewLinksEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :limit, -> { Integer }, optional: false, nullable: false
    end
  end
end
