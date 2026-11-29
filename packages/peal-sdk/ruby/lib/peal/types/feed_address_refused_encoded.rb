# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Peal reads feeds at public HTTPS addresses only, without a user name or a password, on the default port, at most
    # 2048 characters long: `reason` says what this one is not. Nothing was read.
    class FeedAddressRefusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::FeedAddressRefusedEncodedReason }, optional: false, nullable: false
    end
  end
end
