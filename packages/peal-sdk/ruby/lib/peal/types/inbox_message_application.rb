# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # An application (an OAuth client) the workspace's owner let read and answer its direct messages.
    class InboxMessageApplication < Internal::Types::Model
      field :client_id, -> { String }, optional: false, nullable: false, api_name: "clientId"

      field :granted_at, -> { String }, optional: false, nullable: false, api_name: "grantedAt"

      field :granted_by, -> { String }, optional: false, nullable: true, api_name: "grantedBy"
    end
  end
end
