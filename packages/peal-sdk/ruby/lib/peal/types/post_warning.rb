# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Something a post was made without, or will meet, which its request should know of. `channelsDropped`: channels of
    # a set it named are no longer connected, so it goes to the set's other channels only. `queueChannelsDropped`: added
    # to a queue without naming channels, it goes to the queue's, and these are no longer connected. `xNotBilled`: on a
    # server that bills, its channels on X, billed at X's rates, that the billing account cannot pay for now; the post
    # is made all the same, and they fail when due, with nothing sent, unless that changes. Only `posts.validate`
    # answers `xNotBilled`.
    class PostWarning < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::PostWarningChannelsDropped }, key: "channelsDropped"

      member -> { Peal::Types::PostWarningQueueChannelsDropped }, key: "queueChannelsDropped"

      member -> { Peal::Types::PostWarningXNotBilled }, key: "xNotBilled"
    end
  end
end
