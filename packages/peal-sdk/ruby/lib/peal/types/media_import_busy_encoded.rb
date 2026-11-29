# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace already imports two files at once (or has the assistant make two images at once, or has two uploaded
    # files probed at once), or the server runs as many as it takes together: nothing was fetched, made, stored or
    # counted, and an upload being completed stays uploaded for the next call to probe. Ask again in a moment, once one
    # has finished.
    class MediaImportBusyEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
