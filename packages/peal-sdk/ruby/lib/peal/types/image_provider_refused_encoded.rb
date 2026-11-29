# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace's own image provider refused its key, its account, its model or its address, answered with a
    # redirect, which Peal never follows (the address is not the API's), or its key must be typed again (`reason`, and
    # the provider's `status` when it answered). Nothing was spent of Peal's assistant requests. Fix the settings in the
    # workspace's assistant settings (`PUT /api/v1/assistant/image-provider`, which needs assistant:configure), or
    # remove them to make images with the server's model again.
    class ImageProviderRefusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::ImageProviderRefusedEncodedReason }, optional: false, nullable: false

      field :status, -> { Integer }, optional: false, nullable: true
    end
  end
end
