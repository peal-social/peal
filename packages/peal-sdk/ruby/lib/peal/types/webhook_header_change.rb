# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A header in a change of an endpoint's list. Without `value`, it keeps the value the endpoint has under that name.
    class WebhookHeaderChange < Internal::Types::Model
      field :name, -> { String }, optional: false, nullable: false

      field :value, -> { String }, optional: true, nullable: false
    end
  end
end
