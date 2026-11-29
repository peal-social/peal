# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Peal sends a workspace's drafts, prompts and key only to a public HTTPS address on the default port, without a
    # user name, a password, a query or a fragment, at most 2048 characters long: `reason` says what this one is not.
    # Nothing was saved.
    class AiProviderAddressRefusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::ImageProviderAddressRefusal }, optional: false, nullable: false
    end
  end
end
