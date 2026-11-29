# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Whether the platform still lets the account answer a conversation, and until when.
    class InboxReplyWindow < Internal::Types::Model
      field :closes_at, -> { String }, optional: false, nullable: true, api_name: "closesAt"

      field :open, -> { Internal::Types::Boolean }, optional: false, nullable: false

      field :person_closes_at, -> { String }, optional: false, nullable: true, api_name: "personClosesAt"
    end
  end
end
