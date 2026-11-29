# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The ceiling is in another currency than the ad account's (`accountCurrency`): nothing was changed.
    class CeilingCurrencyMismatchEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::CeilingCurrencyMismatchEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :account_currency, -> { String }, optional: false, nullable: false, api_name: "accountCurrency"
    end
  end
end
