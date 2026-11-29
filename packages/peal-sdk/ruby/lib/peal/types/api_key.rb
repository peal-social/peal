# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # An API key as listed. Never the key itself, which is shown once.
    class APIKey < Internal::Types::Model
      field :created_at, -> { String }, optional: false, nullable: false, api_name: "createdAt"

      field :created_by, -> { Peal::Types::APIKeyMaker }, optional: false, nullable: true, api_name: "createdBy"

      field :expires_at, -> { String }, optional: false, nullable: true, api_name: "expiresAt"

      field :id, -> { String }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: false

      field :permissions, -> { Internal::Types::Array[Peal::Types::Permission] }, optional: false, nullable: false

      field :start, -> { String }, optional: false, nullable: true
    end
  end
end
