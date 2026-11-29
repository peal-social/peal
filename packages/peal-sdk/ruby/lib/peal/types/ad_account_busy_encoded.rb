# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The ad account has `boosts` boosts that run, may run or are being made, or, for a disconnection, are paused: they
    # are stopped before the account is disconnected or its spending turned off, so nothing spends that Peal no longer
    # follows.
    class AdAccountBusyEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::AdAccountBusyEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :boosts, -> { Integer }, optional: false, nullable: false
    end
  end
end
