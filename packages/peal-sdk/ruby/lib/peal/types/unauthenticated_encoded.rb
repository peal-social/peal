# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Sign in, or send an API key as a bearer token: the request has no valid credentials.
    class UnauthenticatedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::UnauthenticatedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
