# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has no key stored for its image provider, its stored key can no longer be read, or the new `baseUrl`
    # is not the address the key was typed for (any change of host or path counts): a key is never sent to another
    # address. Send `apiKey` in the same request. Nothing was saved.
    class ImageProviderKeyRequiredEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
