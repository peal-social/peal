# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Something a workspace holds more of than its plan allows: `used` of `limit`, where the plan allows `allowed`.
    class Excess < Internal::Types::Model
      field :allowed, -> { Integer }, optional: false, nullable: false

      field :limit, -> { Peal::Types::HeldLimit }, optional: false, nullable: false

      field :used, -> { Integer }, optional: false, nullable: false
    end
  end
end
