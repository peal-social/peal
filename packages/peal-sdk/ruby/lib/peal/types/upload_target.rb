# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # How to send the file. `single`: one PUT of the whole file, up to 16 MiB, which only creates it (sent again once
    # the file is stored, the store answers 412). `multipart`: one PUT per part, in any order, several at once, each of
    # which can be sent again.
    class UploadTarget < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::UploadTargetSingle }, key: "single"

      member -> { Peal::Types::UploadTargetMultipart }, key: "multipart"
    end
  end
end
