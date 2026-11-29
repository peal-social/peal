# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The time asked for has passed. A time up to a minute ago publishes now.
    class ScheduleInPastEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
