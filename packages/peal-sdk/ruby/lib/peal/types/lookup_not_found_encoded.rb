# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The channel's platform has no lookup of this name: list the channel's lookups for those it has.
    class LookupNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
