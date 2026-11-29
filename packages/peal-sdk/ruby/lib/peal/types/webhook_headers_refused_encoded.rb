# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A header given without `value` keeps the value the endpoint has under that name: the endpoint has none, so give
    # its value. Nothing was saved.
    class WebhookHeadersRefusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
