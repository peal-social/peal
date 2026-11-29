# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace makes no video: no provider and model are chosen for videos (`notSet`: `PUT
    # .../assistant/models/video`), or the chosen provider's key can no longer be read (`keyUnreadable`: connect the
    # provider again with its key). Nothing was asked or counted.
    class VideoUnavailableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::VideoUnavailableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::VideoUnavailableEncodedReason }, optional: false, nullable: false
    end
  end
end
