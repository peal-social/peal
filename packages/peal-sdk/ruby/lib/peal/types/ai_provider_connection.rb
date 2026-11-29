# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A provider the workspace connected with a key of its own: where it is reached, and that its key is kept. The key
    # is never shown. What the workspace uses it for is `assistant.models`' to say.
    class AiProviderConnection < Internal::Types::Model
      field :base_url, -> { String }, optional: false, nullable: false, api_name: "baseUrl"

      field :key_set, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "keySet"

      field :key_unreadable, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "keyUnreadable"

      field :provider, -> { Peal::Types::AiProvider }, optional: false, nullable: false

      field :updated_at, -> { String }, optional: false, nullable: false, api_name: "updatedAt"
    end
  end
end
