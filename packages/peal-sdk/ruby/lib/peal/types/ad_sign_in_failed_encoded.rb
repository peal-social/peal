# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A sign-in to an ad network did not come to a connection. `denied`: the person refused, or left out the permission
    # reading needs. `expired`: the sign-in is unknown, was completed already, is older than 15 minutes or was started
    # by someone else: start again. `failed`: the network refused the exchange. `notConfigured`: the server has no key
    # to encrypt the token with.
    class AdSignInFailedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::AdSignInFailedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::AdSignInFailedEncodedReason }, optional: false, nullable: false
    end
  end
end
