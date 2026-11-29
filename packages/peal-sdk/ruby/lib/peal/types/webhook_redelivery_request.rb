# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Which deliveries to send again: these (`deliveryIds`), or an endpoint's failed deliveries made in a time range, of
    # a type.
    class WebhookRedeliveryRequest < Internal::Types::Model
      extend Peal::Internal::Types::Union

      member -> { Peal::Types::WebhookRedeliveryByIDs }

      member -> { Peal::Types::WebhookRedeliveryOfFailed }
    end
  end
end
