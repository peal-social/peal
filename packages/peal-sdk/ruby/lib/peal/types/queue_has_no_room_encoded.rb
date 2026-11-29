# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The queue `queueId` has no slot for the post: it has no slot at all (`noSlots`), or every slot of the year to come
    # is taken (`full`). Add slots to the queue, or choose a time. Nothing was made or moved.
    class QueueHasNoRoomEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::QueueHasNoRoomEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :queue_id, -> { String }, optional: false, nullable: false, api_name: "queueId"

      field :reason, -> { Peal::Types::QueueNoRoom }, optional: false, nullable: false
    end
  end
end
