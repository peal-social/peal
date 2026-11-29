# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # How many of the API keys a member made would stop working if they were removed or given another role. Keys made
    # before Peal recorded their maker are not counted, as they stay.
    class APIKeysAtStake < Internal::Types::Model
      field :removal, -> { Integer }, optional: false, nullable: false

      field :roles, -> { Peal::Types::APIKeysAtStakeRoles }, optional: false, nullable: false
    end
  end
end
