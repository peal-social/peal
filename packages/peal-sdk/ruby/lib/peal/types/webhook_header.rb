# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A header every delivery to the endpoint carries, as a gateway in front of the receiver may ask.
    class WebhookHeader < Internal::Types::Model
      field :name, -> { String }, optional: false, nullable: false

      field :value, -> { String }, optional: false, nullable: false
    end
  end
end
