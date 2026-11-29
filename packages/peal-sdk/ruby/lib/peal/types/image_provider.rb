# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The image provider a workspace brought: where its prompts go and which model is asked. Its key is never shown.
    class ImageProvider < Internal::Types::Model
      field :base_url, -> { String }, optional: false, nullable: false, api_name: "baseUrl"

      field :key_set, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "keySet"

      field :key_unreadable, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "keyUnreadable"

      field :model, -> { String }, optional: false, nullable: false

      field :provider, -> { Peal::Types::AiImageProvider }, optional: false, nullable: false

      field :updated_at, -> { String }, optional: false, nullable: false, api_name: "updatedAt"
    end
  end
end
