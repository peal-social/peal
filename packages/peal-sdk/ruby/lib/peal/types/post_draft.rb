# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A draft as a member writes it: what it says, the channels it is for so far, and the options it has on some of
    # them. Its text, media and options are checked against each platform's rules when it is scheduled.
    class PostDraft < Internal::Types::Model
      field :channel_ids, -> { Internal::Types::Array[String] }, optional: false, nullable: false, api_name: "channelIds"

      field :channel_sets, -> { Internal::Types::Array[String] }, optional: true, nullable: false, api_name: "channelSets"

      field :content, -> { Peal::Types::PostContent }, optional: false, nullable: false

      field :default_signatures, -> { Internal::Types::Boolean }, optional: true, nullable: false, api_name: "defaultSignatures"

      field :options, -> { Internal::Types::Array[Peal::Types::ChannelOptions] }, optional: true, nullable: false

      field :shorten_links, -> { Internal::Types::Boolean }, optional: true, nullable: false, api_name: "shortenLinks"

      field :signature_id, -> { String }, optional: true, nullable: false, api_name: "signatureId"

      field :tag_ids, -> { Internal::Types::Array[String] }, optional: true, nullable: false, api_name: "tagIds"
    end
  end
end
