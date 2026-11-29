# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The pending media, and how to send its file.
    class PreparedUpload < Internal::Types::Model
      field :media, -> { Peal::Types::Media }, optional: false, nullable: false

      field :upload, -> { Peal::Types::UploadTarget }, optional: false, nullable: false
    end
  end
end
