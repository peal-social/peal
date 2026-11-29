# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace composes no slide video: no service is chosen for it (`notSet`: connect Shotstack with `PUT
    # .../assistant/providers/shotstack`, then choose it with `PUT .../assistant/models/composition`), or the chosen
    # service's key can no longer be read (`keyUnreadable`: connect it again with its key). Nothing was asked or
    # counted.
    class CompositionUnavailableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::CompositionUnavailableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::CompositionUnavailableEncodedReason }, optional: false, nullable: false
    end
  end
end
