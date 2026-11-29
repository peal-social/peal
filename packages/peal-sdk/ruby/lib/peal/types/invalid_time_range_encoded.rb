# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The range ends before it starts, or spans more than the list takes: 62 days for the posts scheduled in a range.
    class InvalidTimeRangeEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
