# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Ads are off on this server, or the ad network asked for is not set up on it: its operator turns them on.
    class AdsUnavailableEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
