# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A partner account, with what it holds.
    class PartnerOverview < Internal::Types::Model
      field :partner, -> { Peal::Types::Partner }, optional: false, nullable: false

      field :usage, -> { Peal::Types::PartnerUsage }, optional: false, nullable: false
    end
  end
end
