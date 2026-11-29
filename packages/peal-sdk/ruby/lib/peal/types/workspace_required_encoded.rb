# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The request names no workspace, and its credential belongs to none: send the workspace's id in the
    # `Peal-Workspace` header, as a session, the command line's sign-in and a partner key do. An API key or an
    # application bound to a workspace need not. Nothing was done.
    class WorkspaceRequiredEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::WorkspaceRequiredEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
