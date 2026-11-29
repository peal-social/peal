# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Whether the creator can post now: `ready` with their settings, or `blocked` with the reason.
    class TikTokAccountPosting < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::TikTokAccountPostingReady }, key: "ready"

      member -> { Peal::Types::TikTokAccountPostingBlocked }, key: "blocked"
    end
  end
end
