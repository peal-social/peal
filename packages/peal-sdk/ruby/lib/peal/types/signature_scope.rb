# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a signature is meant for: every channel of the workspace (`workspace`), those of one `platform`, or one
    # `channel`.
    class SignatureScope < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::SignatureScopeWorkspace }, key: "workspace"

      member -> { Peal::Types::SignatureScopePlatform }, key: "platform"

      member -> { Peal::Types::SignatureScopeChannel }, key: "channel"
    end
  end
end
