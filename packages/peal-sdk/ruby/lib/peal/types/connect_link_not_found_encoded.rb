# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # No such connect link: the workspace has none with this id, or the token opens nothing. Every miss reads the same.
    class ConnectLinkNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
