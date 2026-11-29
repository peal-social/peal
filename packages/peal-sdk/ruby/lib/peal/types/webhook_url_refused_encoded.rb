# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Peal does not deliver to this address; `reason` says why. Nothing was saved.
    class WebhookURLRefusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::WebhookURLRefusal }, optional: false, nullable: false
    end
  end
end
