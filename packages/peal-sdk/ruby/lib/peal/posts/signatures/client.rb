# frozen_string_literal: true

module Peal
  module Posts
    module Signatures
      class Client
        # @param client [Peal::Internal::Http::RawClient]
        #
        # @return [void]
        def initialize(client:)
          @client = client
        end

        # Lists the workspace's signatures, oldest first. Needs post:read.
        #
        # @param request_options [Hash]
        # @param _params [Hash]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        #
        # @example
        #   client.posts.signatures.list
        #
        # @return [Array[Peal::Types::Signature]]
        def list(request_options: {}, **_params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "GET",
            path: "api/v1/posts/signatures",
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            Peal::Internal::Types::Utils.coerce(Internal::Types::Array[Peal::Types::Signature], (response.body.to_s.empty? ? nil : JSON.parse(response.body, symbolize_names: true)))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Adds a signature to the workspace: a name no other signature of the workspace has whatever its case, a text of
        # 2000 characters at most, and the `scope` it is meant for (the whole `workspace`, a `platform`, or one
        # `channel` of the workspace). With `isDefault`, new posts that ask for the default signatures take it in its
        # scope, and the signature that was the default of that scope is one no longer. A signature is text of the post
        # once added: it counts against each platform's limit when the post is scheduled. A workspace keeps 50
        # signatures at most. Needs post:update, and channel:read for a channel's.
        #
        # @param request_options [Hash]
        # @param params [Peal::Types::SignatureDetails]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        #
        # @example
        #   client.posts.signatures.create(
        #     is_default: true,
        #     name: "Shop footer",
        #     text: "Harbour Coffee, 12 Quay Street. Open daily from 7am."
        #   )
        #
        # @return [Peal::Types::Signature]
        def create(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "POST",
            path: "api/v1/posts/signatures",
            body: Peal::Types::SignatureDetails.new(params).to_h,
            request_options: request_options,
            max_retries: 0
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            (response.body.to_s.empty? ? nil : Peal::Types::Signature.load(response.body))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Replaces a signature's name, text, scope and whether it is a default. Posts that already hold its text keep it
        # as it was. Needs post:update, and channel:read for a channel's.
        #
        # @param request_options [Hash]
        # @param params [Peal::Types::SignatureDetails]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :signature_id
        #
        # @example
        #   client.posts.signatures.update(
        #     signature_id: "signatureId",
        #     is_default: true,
        #     name: "Shop footer",
        #     text: "Harbour Coffee, 12 Quay Street. Open daily from 7am."
        #   )
        #
        # @return [Peal::Types::Signature]
        def update(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          path_param_names = %i[signature_id]
          body_params = params.except(*path_param_names)

          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "PUT",
            path: "api/v1/posts/signatures/#{URI.encode_uri_component(params[:signature_id].to_s)}",
            body: Peal::Types::SignatureDetails.new(body_params).to_h,
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            (response.body.to_s.empty? ? nil : Peal::Types::Signature.load(response.body))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Deletes a signature. Posts that already hold its text keep it. Needs post:update.
        #
        # @param request_options [Hash]
        # @param params [Hash]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :signature_id
        #
        # @example
        #   client.posts.signatures.delete(signature_id: "signatureId")
        #
        # @return [untyped]
        def delete(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "DELETE",
            path: "api/v1/posts/signatures/#{URI.encode_uri_component(params[:signature_id].to_s)}",
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          return if code.between?(200, 299)

          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end
    end
  end
end
