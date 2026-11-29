# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A company page a LinkedIn post names. LinkedIn links it where the post's text holds `@` followed by its name.
    class LinkedInMention < Internal::Types::Model
      field :name, -> { String }, optional: false, nullable: false

      field :urn, -> { String }, optional: false, nullable: false
    end
  end
end
