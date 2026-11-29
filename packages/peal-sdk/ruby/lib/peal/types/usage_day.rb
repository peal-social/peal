# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A day (UTC) of a workspace's usage: what it held when the daily snapshot ran, shortly after the day ended (00:11
    # UTC, or up to 12 hours later), and what happened that day. What the snapshot counts is null for a day the server
    # took no snapshot of.
    class UsageDay < Internal::Types::Model
      field :assistant_images, -> { Integer }, optional: false, nullable: false, api_name: "assistantImages"

      field :assistant_requests, -> { Integer }, optional: false, nullable: true, api_name: "assistantRequests"

      field :billable_accounts, -> { Integer }, optional: false, nullable: true, api_name: "billableAccounts"

      field :by_platform, -> { Internal::Types::Array[Peal::Types::PlatformPosts] }, optional: false, nullable: false, api_name: "byPlatform"

      field :channels, -> { Integer }, optional: false, nullable: true

      field :day, -> { String }, optional: false, nullable: false

      field :media_storage, -> { Integer }, optional: false, nullable: true, api_name: "mediaStorage"

      field :members, -> { Integer }, optional: false, nullable: true

      field :outbound_messages, -> { Integer }, optional: false, nullable: false, api_name: "outboundMessages"

      field :published_posts, -> { Integer }, optional: false, nullable: false, api_name: "publishedPosts"
    end
  end
end
