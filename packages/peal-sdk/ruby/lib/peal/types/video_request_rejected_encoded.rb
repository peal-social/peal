# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The provider chosen for videos does not make this aspect (`aspectNotOffered`), does not take this length or takes
    # none (`durationNotOffered`), or takes no first frame (`imageNotOffered`); or `imageMediaId` names no ready image
    # of the workspace's library (`imageNotFound`). What each provider takes is `peal-contract/ai-providers`' `video`.
    # Nothing was asked or counted.
    class VideoRequestRejectedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::VideoRequestRejectedEncodedReason }, optional: false, nullable: false
    end
  end
end
