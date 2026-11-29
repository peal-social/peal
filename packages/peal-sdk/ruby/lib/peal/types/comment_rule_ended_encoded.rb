# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The comment rule ended (`reason`) and changes no more: start another one. Nothing was changed.
    class CommentRuleEndedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::CommentRuleEndedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::CommentRuleEndReason }, optional: false, nullable: false
    end
  end
end
