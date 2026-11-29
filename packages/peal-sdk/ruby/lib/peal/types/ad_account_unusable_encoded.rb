# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The ad account cannot take a boost now. `status`: its network does not let it run ads (disabled, unpaid, in
    # review, closed). `reconnectNeeded`: the network refused its sign-in, whose person signs in again. `permission`:
    # its sign-in did not allow making and running ads.
    class AdAccountUnusableEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::AdAccountUnusableEncodedReason }, optional: false, nullable: false
    end
  end
end
