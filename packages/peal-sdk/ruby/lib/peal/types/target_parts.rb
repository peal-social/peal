# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Where a post's parts are on a channel. Parts go out in order, and nothing is sent after one that failed, was
    # cancelled or has no confirmed outcome. A repost sends from the part that stopped, never one that is live; a target
    # failed as `partsNotSent` takes none.
    class TargetParts < Internal::Types::Model
      field :count, -> { Integer }, optional: false, nullable: false

      field :live, -> { Internal::Types::Array[Peal::Types::LivePart] }, optional: false, nullable: false
    end
  end
end
