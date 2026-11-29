# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Why one post of several was not made: the error `posts.create` would have answered for it alone, with the same
    # fields. `Forbidden` is a post that needs a permission the others do not, such as media:read for one that shows
    # media.
    class PostRefusal < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::PostContentInvalidEncoded }, key: "PostContentInvalid"

      member -> { Peal::Types::UnknownChannelsEncoded }, key: "UnknownChannels"

      member -> { Peal::Types::UnknownMediaEncoded }, key: "UnknownMedia"

      member -> { Peal::Types::ScheduleInPastEncoded }, key: "ScheduleInPast"

      member -> { Peal::Types::InvalidTimeZoneEncoded }, key: "InvalidTimeZone"

      member -> { Peal::Types::PlanLimitReachedEncoded }, key: "PlanLimitReached"

      member -> { Peal::Types::IdempotencyKeyReusedEncoded }, key: "IdempotencyKeyReused"

      member -> { Peal::Types::PostNotFoundEncoded }, key: "PostNotFound"

      member -> { Peal::Types::DuplicatePostEncoded }, key: "DuplicatePost"

      member -> { Peal::Types::ForbiddenEncoded }, key: "Forbidden"

      member -> { Peal::Types::UnknownTagsEncoded }, key: "UnknownTags"

      member -> { Peal::Types::ChannelSetNotFoundEncoded }, key: "ChannelSetNotFound"

      member -> { Peal::Types::SignatureNotFoundEncoded }, key: "SignatureNotFound"

      member -> { Peal::Types::QueueNotFoundEncoded }, key: "QueueNotFound"

      member -> { Peal::Types::QueueHasNoRoomEncoded }, key: "QueueHasNoRoom"
    end
  end
end
