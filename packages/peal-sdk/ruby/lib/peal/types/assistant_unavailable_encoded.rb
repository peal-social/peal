# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The writing assistant is off on this server: no language model is configured.
    class AssistantUnavailableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::AssistantUnavailableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
