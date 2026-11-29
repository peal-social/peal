# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The API key or the OAuth client a request came through.
    class ActivityApplication < Internal::Types::Model
      field :id, -> { String }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: true
    end
  end
end
