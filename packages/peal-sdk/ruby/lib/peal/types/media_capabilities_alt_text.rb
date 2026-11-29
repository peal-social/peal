# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What the platform takes of each file's alt text.
    class MediaCapabilitiesAltText < Internal::Types::Model
      field :max_length, -> { Integer }, optional: false, nullable: false, api_name: "maxLength"

      field :shown, -> { Internal::Types::Boolean }, optional: false, nullable: true
    end
  end
end
