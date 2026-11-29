# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The return address was refused: it is not an HTTPS address (or HTTP on this machine), or its origin is not one the
    # workspace's partner account registered. A workspace without a partner account takes no return address. Nothing was
    # created.
    class ReturnURLNotAllowedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
