# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A value cannot be kept; `field` names it. A name is empty, too long or holds control characters; a logo is not an
    # HTTPS URL on the default port; an accent colour is not `#RRGGBB`, or has less than 3:1 contrast against white or
    # against `#FAFAF9`; a return origin is not an origin (scheme, host and port: HTTPS, or HTTP on this machine alone),
    # or there are more than a partner registers; a partner key was asked for a permission only people hold. Nothing was
    # saved.
    class PartnerDetailsInvalidEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::PartnerDetailsInvalidEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :field, -> { Peal::Types::PartnerDetailField }, optional: false, nullable: false
    end
  end
end
