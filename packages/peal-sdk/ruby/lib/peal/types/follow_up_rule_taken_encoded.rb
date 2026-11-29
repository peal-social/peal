# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post, or the channel, already has a follow-up rule that has not ended (`ruleId`): change that one, or stop it
    # first. Nothing was started.
    class FollowUpRuleTakenEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :rule_id, -> { String }, optional: false, nullable: false, api_name: "ruleId"
    end
  end
end
