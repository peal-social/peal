# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The endpoint is off, so nothing is sent to it: turn it on first.
    class WebhookEndpointDisabledEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::WebhookEndpointDisabledEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
