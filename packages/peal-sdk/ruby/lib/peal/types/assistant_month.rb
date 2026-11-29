# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # One of the assistant's meters this calendar month (UTC), on a server that bills, for the server's models: what the
    # billing account's month includes, what its workspaces used, the most they may use, and the price past the
    # allowance.
    class AssistantMonth < Internal::Types::Model
      field :allowance, -> { Integer }, optional: false, nullable: false

      field :ceiling, -> { Peal::Types::Money }, optional: false, nullable: false

      field :most, -> { Integer }, optional: false, nullable: false

      field :price, -> { Peal::Types::UnitPrice }, optional: false, nullable: false

      field :price_confirmed, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "priceConfirmed"

      field :resets_at, -> { String }, optional: false, nullable: false, api_name: "resetsAt"

      field :used, -> { Integer }, optional: false, nullable: false
    end
  end
end
