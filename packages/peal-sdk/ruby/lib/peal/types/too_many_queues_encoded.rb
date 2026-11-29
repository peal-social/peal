# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace keeps `allowed` queues, the most it may: delete one before adding another. Nothing was created.
    class TooManyQueuesEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :allowed, -> { Integer }, optional: false, nullable: false
    end
  end
end
