# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a channel can carry of a comment rule.
    class ChannelCommentRule < Internal::Types::Model
      field :channel_id, -> { String }, optional: false, nullable: false, api_name: "channelId"

      field :platform, -> { Peal::Types::Platform }, optional: false, nullable: false

      field :private_reply, -> { Peal::Types::CommentRulePrivateAbility }, optional: false, nullable: false, api_name: "privateReply"

      field :reply, -> { Peal::Types::CommentRuleAbility }, optional: false, nullable: false
    end
  end
end
