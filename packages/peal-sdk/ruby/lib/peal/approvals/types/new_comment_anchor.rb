# frozen_string_literal: true

require_relative "../../../peal"

module Peal
  module Approvals
    module Types
      # What the new thread is about: the post on one channel, or some words of its text there. Leave it out for a
      # comment on the whole post, and for an answer.
      class NewCommentAnchor < Internal::Types::Model
        field :channel_id, -> { String }, optional: false, nullable: false, api_name: "channelId"

        field :selection, -> { Peal::Approvals::Types::NewCommentAnchorSelection }, optional: true, nullable: false
      end
    end
  end
end
