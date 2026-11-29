# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Another post of the workspace sends the same content (the text the channel receives and the same media, in the
    # same order) to some of the same channels, less than 23 hours from this one's time: nothing was made. `duplicates`
    # names each such channel and that post. Only posts that go out or went out count, those that wait for an approval
    # among them: not drafts, cancelled posts, nor a channel where the post failed. When it is meant, send the request
    # again with `allowDuplicate: true`.
    class DuplicatePostEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :duplicates, -> { Internal::Types::Array[Peal::Types::DuplicateOnChannel] }, optional: false, nullable: false
    end
  end
end
