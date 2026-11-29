# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The range of days ends before it starts, or spans more days than the endpoint takes: 366, or 92 for a workspace's
    # usage.
    class InvalidDateRangeEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
