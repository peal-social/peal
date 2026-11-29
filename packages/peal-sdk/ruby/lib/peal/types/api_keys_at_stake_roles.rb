# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # By role, how many would stop working if the member's role became that one: a key whose permissions the new role
    # does not hold is revoked.
    class APIKeysAtStakeRoles < Internal::Types::Model
      field :admin, -> { Integer }, optional: false, nullable: false

      field :contributor, -> { Integer }, optional: false, nullable: false

      field :editor, -> { Integer }, optional: false, nullable: false

      field :owner, -> { Integer }, optional: false, nullable: false

      field :viewer, -> { Integer }, optional: false, nullable: false
    end
  end
end
