# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A change that could break a client, which the versioning policy allows only when decided on.
    class BreakingChange < Internal::Types::Model
      field :change, -> { String }, optional: false, nullable: false

      field :reason, -> { String }, optional: false, nullable: false
    end
  end
end
