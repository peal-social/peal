# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The partner account as a whole: its workspaces share one plan and one channel count.
    class PartnerHealthAccount < Internal::Types::Model
      field :over_plan, -> { Internal::Types::Boolean }, optional: false, nullable: true, api_name: "overPlan"
    end
  end
end
