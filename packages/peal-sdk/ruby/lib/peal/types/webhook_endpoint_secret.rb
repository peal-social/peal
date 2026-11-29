# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A webhook endpoint with its signing secret, answered once, when the endpoint is created or its secret rotated.
    class WebhookEndpointSecret < Internal::Types::Model
      field :endpoint, -> { Peal::Types::WebhookEndpoint }, optional: false, nullable: false

      field :secret, -> { String }, optional: false, nullable: false
    end
  end
end
