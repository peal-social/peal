# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The follow-up rule ended (`reason`) and changes no more: start another one. Nothing was changed.
    class FollowUpRuleEndedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::FollowUpRuleEndedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::FollowUpEndReason }, optional: false, nullable: false
    end
  end
end
