# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A workspace a credential names: its id and its name, nothing of it.
    class CredentialWorkspace < Internal::Types::Model
      field :id, -> { String }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: false
    end
  end
end
