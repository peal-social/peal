# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # No `model` was sent and Peal knows none to use: to test a provider whose model the workspace's text is not written
    # with and that Peal suggests none for, or to choose a provider for a use that takes a model (every use but
    # `composition`). Send `model` in the same request. Nothing was sent or saved.
    class AiModelRequiredEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
