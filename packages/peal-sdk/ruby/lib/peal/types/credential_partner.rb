# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The partner account a partner key belongs to.
    class CredentialPartner < Internal::Types::Model
      field :id, -> { String }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: false
    end
  end
end
