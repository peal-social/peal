# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A request the client sends straight to the media store, with the file's bytes as its body. Send the headers
    # exactly as given: the store checks them.
    class SignedRequest < Internal::Types::Model
      field :headers, -> { Internal::Types::Hash[String, String] }, optional: false, nullable: false

      field :method_, -> { Peal::Types::SignedRequestMethod }, optional: false, nullable: false, api_name: "method"

      field :url, -> { String }, optional: false, nullable: false
    end
  end
end
