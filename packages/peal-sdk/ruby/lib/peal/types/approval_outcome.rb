# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What approving a post did: the post is scheduled, or, when `late`, back to draft and still approved.
    class ApprovalOutcome < Internal::Types::Model
      field :approval, -> { Peal::Types::ApprovalRequest }, optional: false, nullable: false

      field :late, -> { Internal::Types::Boolean }, optional: false, nullable: false
    end
  end
end
