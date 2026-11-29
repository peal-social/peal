# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A chat to connect with its platform's secret, by `platform`.
    class ConnectChat < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :platform

      member -> { Peal::Types::ConnectDiscordChat }, key: "discord"

      member -> { Peal::Types::ConnectTelegramChat }, key: "telegram"
    end
  end
end
