# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Where a media is in its life. `pending`: waiting for the client to upload the file. `uploaded`: stored with the
    # declared size and type, not probed yet (`probe` says why). `ready`: probed, and usable in posts. `rejected`: the
    # stored file was not the declared one, and was deleted.
    class MediaStatus < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::MediaStatusPending }, key: "pending"

      member -> { Peal::Types::MediaStatusUploaded }, key: "uploaded"

      member -> { Peal::Types::MediaStatusReady }, key: "ready"

      member -> { Peal::Types::MediaStatusRejected }, key: "rejected"
    end
  end
end
