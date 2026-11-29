# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Which workspace an OAuth client's token acts in. `unbound`: none, as the command line's, and it acts in the
    # person's workspaces as each decides; `bound`: the workspace it was bound to (MCP clients), with what it may do
    # there; `left`: the workspace it was bound to, which the person has left since, so it may do nothing anywhere until
    # the client connects again.
    class CredentialBinding < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::CredentialBindingUnbound }, key: "unbound"

      member -> { Peal::Types::CredentialBindingBound }, key: "bound"

      member -> { Peal::Types::CredentialBindingLeft }, key: "left"
    end
  end
end
