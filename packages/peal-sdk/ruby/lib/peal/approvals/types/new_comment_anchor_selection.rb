# frozen_string_literal: true

require_relative "../../../peal"

module Peal
  module Approvals
    module Types
      # Some words of the post's text on the channel. Leave it out for a thread about the post on that channel as a
      # whole.
      class NewCommentAnchorSelection < Internal::Types::Model
        field :quote, -> { String }, optional: false, nullable: false

        field :start, -> { Integer }, optional: false, nullable: false
      end
    end
  end
end
