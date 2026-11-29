# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A lookup a channel has: its name, the fields its input takes, whether its answer comes in pages, and the options
    # of the platform whose values it answers.
    class LookupDescription < Internal::Types::Model
      field :fills, -> { Internal::Types::Array[String] }, optional: false, nullable: false

      field :input, -> { Internal::Types::Array[Peal::Types::FieldDescription] }, optional: false, nullable: false

      field :name, -> { Peal::Types::LookupName }, optional: false, nullable: false

      field :paged, -> { Internal::Types::Boolean }, optional: false, nullable: false

      field :platform, -> { Peal::Types::Platform }, optional: false, nullable: false
    end
  end
end
