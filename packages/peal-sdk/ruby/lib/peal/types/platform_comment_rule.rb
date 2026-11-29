# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a comment rule can carry on a platform, on this server, before any channel's own standing. A channel there
    # may still need to be connected again, or, for the private message, its messages turned on, and an Instagram
    # account connected through Meta's unified login sends none.
    class PlatformCommentRule < Internal::Types::Model
      field :platform, -> { Peal::Types::Platform }, optional: false, nullable: false

      field :private_reply, -> { Peal::Types::PlatformCommentRulePrivate }, optional: false, nullable: false, api_name: "privateReply"

      field :reply, -> { Peal::Types::PlatformCommentRuleReply }, optional: false, nullable: false
    end
  end
end
