# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace already has four requests under way to its own text provider, or the server runs as many such
    # requests as it takes together: nothing was sent or counted. Ask again in a moment, once one has finished.
    class TextProviderBusyEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
