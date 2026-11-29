# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The site refused to change the article's post, or the website must be connected again. Nothing changed.
    class ArticleChangeRefusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: false, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
