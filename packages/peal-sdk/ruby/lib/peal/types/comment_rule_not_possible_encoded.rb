# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The rule cannot answer, for `reason`: its keywords are none, more than 10 or longer than 60 characters
    # (`keywords`), its reply is empty (`emptyReply`), it answers on no channel of the inbox (`noChannel`: a post's rule
    # needs a post that went out), or (`channels`) no channel can carry its reply, or it is too long for one that could:
    # `channels` says, for each channel, why not; its private reply is empty (`emptyPrivateReply`), or (`privateReply`)
    # no channel that answers can carry it, or it is too long for one that could: each channel's `privateReply` says why
    # not. Nothing was started or changed.
    class CommentRuleNotPossibleEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::CommentRuleNotPossibleEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :channels, -> { Internal::Types::Array[Peal::Types::ChannelCommentRule] }, optional: false, nullable: false

      field :reason, -> { Peal::Types::CommentRuleRefusal }, optional: false, nullable: false
    end
  end
end
