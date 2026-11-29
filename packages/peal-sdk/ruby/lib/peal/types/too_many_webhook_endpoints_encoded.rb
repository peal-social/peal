# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has `allowed` webhook endpoints, the most it may, whatever its plan: delete one before adding
    # another. Nothing was created.
    class TooManyWebhookEndpointsEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::TooManyWebhookEndpointsEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :allowed, -> { Integer }, optional: false, nullable: false
    end
  end
end
