# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # This server opens partner accounts through its staff only: ask its operator for one.
    class PartnerAccountsClosedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
