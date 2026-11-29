# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Slide videos need a payment method on the workspace's billing account: an owner or an admin adds one on the
    # billing page (`billingUrl`). Peal bills nothing for them, as the workspace's own Shotstack account pays for each
    # render. Nothing was asked or counted. A server that does not bill never answers it.
    class CompositionNeedsPaymentEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :billing_url, -> { String }, optional: false, nullable: false, api_name: "billingUrl"
    end
  end
end
