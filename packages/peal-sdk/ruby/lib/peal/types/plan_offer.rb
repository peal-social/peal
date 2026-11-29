# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A plan a workspace can be on, and what it allows.
    class PlanOffer < Internal::Types::Model
      field :allowances, -> { Peal::Types::PlanAllowances }, optional: false, nullable: false

      field :plan, -> { Peal::Types::Plan }, optional: false, nullable: false

      field :price, -> { Peal::Types::PlanPrice }, optional: false, nullable: true
    end
  end
end
