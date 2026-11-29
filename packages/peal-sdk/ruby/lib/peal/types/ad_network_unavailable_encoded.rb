# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The ad network did not answer, asked to slow down, or could not confirm a change: nothing is known to have
    # changed, the boost stands where it did, and trying again later is safe. `retryAfterSeconds` is how long the
    # network asked to wait, when it said.
    class AdNetworkUnavailableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::AdNetworkUnavailableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :retry_after_seconds, -> { Integer }, optional: false, nullable: true, api_name: "retryAfterSeconds"
    end
  end
end
