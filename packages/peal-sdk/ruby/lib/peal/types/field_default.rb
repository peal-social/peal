# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a field has when it is left out.
    class FieldDefault < Internal::Types::Model
      extend Peal::Internal::Types::Union

      member -> { Internal::Types::Boolean }

      member -> { Float }

      member -> { String }
    end
  end
end
