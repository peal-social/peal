# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The ad account's own spend cap, set at its network, leaves `room` once what its boosts already commit is taken
    # off, and the boost would commit `requested`, in minor units of `currency`. Nothing was reserved or sent. The cap
    # is raised at the network, never by Peal.
    class AdAccountSpendCapExceededEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :currency, -> { String }, optional: false, nullable: false

      field :requested, -> { Integer }, optional: false, nullable: false

      field :room, -> { Integer }, optional: false, nullable: false
    end
  end
end
