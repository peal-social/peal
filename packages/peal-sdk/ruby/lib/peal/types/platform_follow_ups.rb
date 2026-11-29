# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a follow-up rule can carry on a platform, on this server, kind by kind. A channel there may still need to be
    # connected again (a Bluesky repost), or take a shorter comment.
    class PlatformFollowUps < Internal::Types::Model
      field :comment, -> { Peal::Types::PlatformFollowUpComment }, optional: false, nullable: false

      field :platform, -> { Peal::Types::Platform }, optional: false, nullable: false

      field :repost, -> { Peal::Types::PlatformFollowUpRepost }, optional: false, nullable: false
    end
  end
end
