# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The comment cannot get a private reply: the channel's own account wrote it (`ownComment`), the platform no longer
    # shows it (`gone`), or it was written longer ago than the platform's seven days allow, less Peal's hour (`tooOld`).
    # Nothing was journalled, nor asked of the platform.
    class PrivateReplyNotPossibleEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::PrivateReplyRefusal }, optional: false, nullable: false
    end
  end
end
