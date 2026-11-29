# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A request for a post to go out at a time, in a workspace where it needs an approval first, and what was decided:
    # the record of who approved what, and when.
    class ApprovalRequest < Internal::Types::Model
      field :decision, -> { Peal::Types::ApprovalRequestDecision }, optional: false, nullable: true

      field :id, -> { String }, optional: false, nullable: false

      field :post_id, -> { String }, optional: false, nullable: false, api_name: "postId"

      field :requested_at, -> { String }, optional: false, nullable: false, api_name: "requestedAt"

      field :requested_by, -> { String }, optional: false, nullable: true, api_name: "requestedBy"

      field :requested_by_name, -> { String }, optional: false, nullable: true, api_name: "requestedByName"

      field :requested_via, -> { Peal::Types::ApprovalOrigin }, optional: false, nullable: false, api_name: "requestedVia"

      field :schedule, -> { Peal::Types::PostSchedule }, optional: false, nullable: false

      field :status, -> { Peal::Types::ApprovalStatus }, optional: false, nullable: false

      field :subject_hash, -> { String }, optional: false, nullable: false, api_name: "subjectHash"
    end
  end
end
