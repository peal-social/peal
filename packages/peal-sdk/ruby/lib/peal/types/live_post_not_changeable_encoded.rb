# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post cannot be changed on that channel now. `reason` says why: `notPublished` (not live there),
    # `alreadyRemoved`, `noPlatformId` (Peal has no id for it, as for a post confirmed by hand), `notSupported` (the
    # platform's capabilities say why), `changeInProgress`, `channelUnavailable` (disconnected, turned off or to
    # reconnect), `boostRunning` (stop the boost first) or `approvalRequired` (your posts need an approval: an approver
    # makes the edit).
    class LivePostNotChangeableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::LivePostNotChangeableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::LivePostRefusal }, optional: false, nullable: false
    end
  end
end
