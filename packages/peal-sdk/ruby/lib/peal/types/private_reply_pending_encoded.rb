# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The comment has its private reply, on its way, unconfirmed or sent: its platform takes one a comment, so no other
    # is written. One that failed lets another through.
    class PrivateReplyPendingEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :private_reply_id, -> { String }, optional: false, nullable: false, api_name: "privateReplyId"
    end
  end
end
