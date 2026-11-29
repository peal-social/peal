# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The text provider a workspace brought: the API it speaks, where its drafts go and which model is asked. Its key is
    # never shown.
    class TextProvider < Internal::Types::Model
      field :base_url, -> { String }, optional: false, nullable: false, api_name: "baseUrl"

      field :key_set, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "keySet"

      field :key_unreadable, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "keyUnreadable"

      field :kind, -> { Peal::Types::TextProviderKind }, optional: false, nullable: false

      field :model, -> { String }, optional: false, nullable: false

      field :provider, -> { Peal::Types::AiProvider }, optional: false, nullable: false

      field :updated_at, -> { String }, optional: false, nullable: false, api_name: "updatedAt"
    end
  end
end
