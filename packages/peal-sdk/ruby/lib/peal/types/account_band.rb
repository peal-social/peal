# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A band of the account ladder: the accounts up to `upTo`, each at `monthly`.
    class AccountBand < Internal::Types::Model
      field :monthly, -> { Integer }, optional: false, nullable: false

      field :up_to, -> { Integer }, optional: false, nullable: true, api_name: "upTo"
    end
  end
end
