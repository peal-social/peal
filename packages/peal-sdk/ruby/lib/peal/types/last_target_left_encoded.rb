# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The channel is the last one the post still goes out on: cancel the post instead.
    class LastTargetLeftEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
