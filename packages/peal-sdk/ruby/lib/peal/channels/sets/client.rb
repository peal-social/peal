# frozen_string_literal: true

module Peal
  module Channels
    module Sets
      class Client
        # @param client [Peal::Internal::Http::RawClient]
        #
        # @return [void]
        def initialize(client:)
          @client = client
        end

        # Lists the workspace's channel sets, oldest first, each with the channels it keeps and those of them
        # disconnected since (`unavailableChannelIds`). Needs post:read and channel:read.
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
        #   client.channels.sets.list
        #
        # @return [Array[Peal::Types::ChannelSet]]
        def list(request_options: {}, **_params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "GET",
            path: "api/v1/channels/sets",
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            Peal::Internal::Types::Utils.coerce(Internal::Types::Array[Peal::Types::ChannelSet], (response.body.to_s.empty? ? nil : JSON.parse(response.body, symbolize_names: true)))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Saves a selection of the workspace's channels under a name no other set of the workspace has whatever its
        # case, 50 channels at most, with the options posts take on those whose platform has some (`TargetOptions`, of
        # the channel's platform; unfinished options are kept, and checked when a post that takes them is scheduled). A
        # post names a set by its id or its name (`channelSets`) instead of listing its channels. A workspace keeps 50
        # sets at most. Needs post:update and channel:read.
        #
        # @param request_options [Hash]
        # @param params [Peal::Types::ChannelSetDetails]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        #
        # @example
        #   client.channels.sets.create(
        #     channel_ids: %w[019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34 019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45],
        #     name: "Social",
        #     options: [{
        #       channelId: "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34"
        #     }]
        #   )
        #
        # @return [Peal::Types::ChannelSet]
        def create(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "POST",
            path: "api/v1/channels/sets",
            body: Peal::Types::ChannelSetDetails.new(params).to_h,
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
            (response.body.to_s.empty? ? nil : Peal::Types::ChannelSet.load(response.body))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Replaces a set's name, channels and options: every channel must be connected now, so this is also how a
        # disconnected one is taken out. Posts made with the set before keep their channels. Needs post:update and
        # channel:read.
        #
        # @param request_options [Hash]
        # @param params [Peal::Types::ChannelSetDetails]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :channel_set_id
        #
        # @example
        #   client.channels.sets.update(
        #     channel_set_id: "channelSetId",
        #     channel_ids: %w[019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34 019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45],
        #     name: "Social",
        #     options: [{
        #       channelId: "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34"
        #     }]
        #   )
        #
        # @return [Peal::Types::ChannelSet]
        def update(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          path_param_names = %i[channel_set_id]
          body_params = params.except(*path_param_names)

          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "PUT",
            path: "api/v1/channels/sets/#{URI.encode_uri_component(params[:channel_set_id].to_s)}",
            body: Peal::Types::ChannelSetDetails.new(body_params).to_h,
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            (response.body.to_s.empty? ? nil : Peal::Types::ChannelSet.load(response.body))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Deletes a channel set. Its channels, and the posts made with it, stay. Needs post:update.
        #
        # @param request_options [Hash]
        # @param params [Hash]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :channel_set_id
        #
        # @example
        #   client.channels.sets.delete(channel_set_id: "channelSetId")
        #
        # @return [untyped]
        def delete(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "DELETE",
            path: "api/v1/channels/sets/#{URI.encode_uri_component(params[:channel_set_id].to_s)}",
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
