# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Where to send the browser to sign in to the platform. The platform sends it back to the web app's callback page,
    # which completes the connection.
    class Authorization < Internal::Types::Model
      field :authorization_url, -> { String }, optional: false, nullable: false, api_name: "authorizationUrl"
    end
  end
end
