# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a workspace's people read of its partner account: the account and what it holds, if it has one, and whether
    # they may open one themselves.
    class PartnerStanding < Internal::Types::Model
      field :can_open, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "canOpen"

      field :partner, -> { Peal::Types::Partner }, optional: false, nullable: true

      field :usage, -> { Peal::Types::PartnerUsage }, optional: false, nullable: true
    end
  end
end
