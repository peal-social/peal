# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A comment a rule matched, and what came of it. For a rule with a private reply, a comment it `replied` to also has
    # `privateReplyId`, the private reply made, or `privateCode`, why none was: `waiting` for the public reply to be
    # out; `stopped` (the rule was stopped, paused or lost its private text first); `publicReplyFailed`,
    # `publicReplyUnconfirmed` or `publicReplyWithdrawn` (no private reply follows a public one that is not out); the
    # channel's private ability (`messagesOff`, `noApi`, `unsupported`, `reconnect`, `textTooLong`); or the inbox's
    # refusal, by its name (`MissingPermission` when whoever started the rule may no longer send private replies,
    # `PrivateReplyPending` when the comment has one already, `PrivateReplyNotPossible` past the 7 days,
    # `AllowanceReached`, and others). `privateReplyId`, `privateCode` and `privateStatus` are null to a reader who may
    # not read private replies (engagement:readMessages and, for an application, the owner's consent).
    class CommentRuleMatch < Internal::Types::Model
      field :code, -> { String }, optional: false, nullable: true

      field :comment_id, -> { String }, optional: false, nullable: false, api_name: "commentId"

      field :looked_at, -> { String }, optional: false, nullable: false, api_name: "lookedAt"

      field :outcome, -> { Peal::Types::CommentRuleOutcome }, optional: false, nullable: false

      field :private_code, -> { String }, optional: false, nullable: true, api_name: "privateCode"

      field :private_reply_id, -> { String }, optional: false, nullable: true, api_name: "privateReplyId"

      field :private_status, -> { Peal::Types::CommentRulePrivateStatus }, optional: false, nullable: true, api_name: "privateStatus"

      field :reply_id, -> { String }, optional: false, nullable: true, api_name: "replyId"
    end
  end
end
