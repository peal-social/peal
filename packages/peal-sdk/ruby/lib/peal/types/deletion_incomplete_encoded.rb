# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The deletion cancelled `subscriptionsCancelled` subscriptions at Stripe, at once and for good, then failed:
    # nothing was deleted. The workspaces stay, on the free plan once Stripe confirms, with everything in them. Tell the
    # person their subscriptions were cancelled, then send the deletion again: it cancels nothing more.
    class DeletionIncompleteEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::DeletionIncompleteEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :subscriptions_cancelled, -> { Integer }, optional: false, nullable: false, api_name: "subscriptionsCancelled"
    end
  end
end
