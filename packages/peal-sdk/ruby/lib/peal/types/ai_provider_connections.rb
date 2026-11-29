# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The providers the workspace connected, in the catalogue's order.
    class AiProviderConnections < Internal::Types::Model
      field :providers, -> { Internal::Types::Array[Peal::Types::AiProviderConnection] }, optional: false, nullable: false
    end
  end
end
