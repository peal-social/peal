# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # This server cannot keep a workspace's image or text provider key: its operator has not set the keys that encrypt
    # them (`PEAL_TOKEN_KEYS`). Nothing was saved.
    class AssistantSecretsNotConfiguredEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::AssistantSecretsNotConfiguredEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
