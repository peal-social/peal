# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Who a credential is and what it may do, by its kind: `user`, a person in a session or through an OAuth client (a
    # session names no workspace); `apiKey`, a workspace's API key; `partnerKey`, a partner's key, which names none of
    # the partner's workspaces (`partner.listWorkspaces` lists them). Never the key or the token itself, nor anything a
    # workspace holds beyond its name.
    class Credential < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::CredentialUser }, key: "user"

      member -> { Peal::Types::CredentialAPIKey }, key: "apiKey"

      member -> { Peal::Types::CredentialPartnerKey }, key: "partnerKey"
    end
  end
end
