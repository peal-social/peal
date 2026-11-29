# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The reply is not in a state that allows this: only an unconfirmed reply is confirmed, and only a sent one, which
    # Peal knows the address of, is taken back.
    class ReplyStatusConflictEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::ReplyStatusConflictEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :status, -> { String }, optional: false, nullable: false
    end
  end
end
