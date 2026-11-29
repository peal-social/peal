# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace sent no such private reply, or it went with its comment.
    class InboxPrivateReplyNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
