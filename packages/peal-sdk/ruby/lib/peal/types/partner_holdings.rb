# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a partner holds now.
    class PartnerHoldings < Internal::Types::Model
      field :channels, -> { Integer }, optional: false, nullable: false

      field :workspaces, -> { Integer }, optional: false, nullable: false
    end
  end
end
