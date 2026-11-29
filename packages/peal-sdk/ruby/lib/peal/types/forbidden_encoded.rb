# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The credentials are valid but do not allow this request. `reason` says why: the OAuth client was not given the
    # scope the request takes (`missingScope`, with `scope` and `permission`: the user connects the client again and
    # allows it), the member's role or the API key lacks a permission (`missingPermission`, with `permission`: an owner
    # or an admin changes the role, or creates a key with it), only a person in their own session may do it
    # (`personRequired`), the key or token belongs to another workspace (`wrongWorkspace`), the account is suspended
    # (`suspended`), a browser sent the cookie from another site (`untrustedOrigin`), or the workspace requires two-step
    # verification and the member's account does not have it on (`twoStepRequired`: they turn it on in the web app's
    # account settings, and their sessions, applications and command line work again at once; API keys are never refused
    # for it).
    class ForbiddenEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::ForbiddenEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :permission, -> { Peal::Types::Permission }, optional: true, nullable: false

      field :reason, -> { Peal::Types::ForbiddenReason }, optional: true, nullable: false

      field :scope, -> { String }, optional: true, nullable: false
    end
  end
end
