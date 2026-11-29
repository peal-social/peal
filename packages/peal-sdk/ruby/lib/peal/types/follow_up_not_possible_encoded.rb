# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The rule cannot act, for `reason`: it asks for neither a comment nor a repost (`noAction`), its comment is empty
    # (`emptyComment`), its post was cancelled (`postCancelled`) or goes to no channel (`noChannel`), another rule
    # already follows up all it asks on the post (`alreadyFollowedUp`: stop that one first), nothing of the post is left
    # to publish and no channel it went out on can still be followed up: its seven days passed, it failed, or no channel
    # there carries the rule (`windowPassed`), or (`channels`) no channel can carry what it asks, or its comment is
    # longer than a channel that could carry it takes: `channels` says, for each channel and kind, why not. Nothing was
    # started or changed.
    class FollowUpNotPossibleEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::FollowUpNotPossibleEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :channels, -> { Internal::Types::Array[Peal::Types::ChannelFollowUps] }, optional: false, nullable: false

      field :reason, -> { Peal::Types::FollowUpRefusal }, optional: false, nullable: false
    end
  end
end
