# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The new `url` is on another origin (scheme, host or port) than the endpoint's, and the endpoint has headers: their
    # values are never sent to another origin. Send `headers` again in the same request, each with its `value`, or `[]`
    # to remove them. Nothing was saved.
    class WebhookHeaderValuesRequiredEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
