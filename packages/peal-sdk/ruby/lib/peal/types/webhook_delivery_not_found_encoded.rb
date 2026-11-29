# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The endpoint has no delivery with this id: it never existed, or its log no longer keeps it.
    class WebhookDeliveryNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
