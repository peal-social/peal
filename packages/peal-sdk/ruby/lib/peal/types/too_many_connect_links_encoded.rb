# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has `allowed` connect links waiting to be used, the most it may: revoke some, or wait for them to be
    # used or to expire.
    class TooManyConnectLinksEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :allowed, -> { Integer }, optional: false, nullable: false
    end
  end
end
