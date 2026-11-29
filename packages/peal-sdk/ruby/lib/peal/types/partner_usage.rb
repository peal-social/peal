# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a partner account holds now, and what it held each of the last 35 days.
    class PartnerUsage < Internal::Types::Model
      field :channels, -> { Integer }, optional: false, nullable: false

      field :days, -> { Internal::Types::Array[Peal::Types::PartnerUsageDay] }, optional: false, nullable: false

      field :workspaces, -> { Integer }, optional: false, nullable: false
    end
  end
end
