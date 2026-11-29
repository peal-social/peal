# frozen_string_literal: true

module Peal
  module Automations
    module Queues
      class Client
        # @param client [Peal::Internal::Http::RawClient]
        #
        # @return [void]
        def initialize(client:)
          @client = client
        end

        # Lists the workspace's queues, the default first, then by name, each with its slots, its channels and those of
        # them disconnected since (`unavailableChannelIds`). Needs post:read and channel:read.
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
        #   client.automations.queues.list
        #
        # @return [Array[Peal::Types::Queue]]
        def list(request_options: {}, **_params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "GET",
            path: "api/v1/automations/queues",
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            Peal::Internal::Types::Utils.coerce(Internal::Types::Array[Peal::Types::Queue], (response.body.to_s.empty? ? nil : JSON.parse(response.body, symbolize_names: true)))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Saves a queue. A slot is a weekday and a time of day (`HH:mm`) in the queue's IANA time zone, each pair once,
        # 100 at most: a time daylight saving skips moves to the moment the clocks jump, and a time it repeats happens
        # once. A queue may be for some of the workspace's channels (`channelIds`, connected ones, 50 at most) and one
        # channel set (`channelSetId`), which a post added to it goes to when it names none. Its name is one no other
        # queue of the workspace has, whatever its case. `isDefault` makes it the workspace's default queue, the one a
        # post added to no queue in particular takes, instead of the one that was. The first queue of a workspace is its
        # default. A workspace keeps 20 queues at most. Needs post:update and channel:read.
        #
        # @param request_options [Hash]
        # @param params [Peal::Types::QueueDetails]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        #
        # @example
        #   client.automations.queues.create(
        #     channel_ids: %w[019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34 019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45],
        #     is_default: true,
        #     name: "Weekday mornings",
        #     slots: [{
        #       day: "monday",
        #       time: "09:30"
        #     }, {
        #       day: "wednesday",
        #       time: "09:30"
        #     }, {
        #       day: "friday",
        #       time: "11:00"
        #     }],
        #     time_zone: "Europe/London"
        #   )
        #
        # @return [Peal::Types::Queue]
        def create(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "POST",
            path: "api/v1/automations/queues",
            body: Peal::Types::QueueDetails.new(params).to_h,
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
            (response.body.to_s.empty? ? nil : Peal::Types::Queue.load(response.body))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Answers with a queue of the workspace. Needs post:read and channel:read.
        #
        # @param request_options [Hash]
        # @param params [Hash]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :queue_id
        #
        # @example
        #   client.automations.queues.get(queue_id: "queueId")
        #
        # @return [Peal::Types::Queue]
        def get(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "GET",
            path: "api/v1/automations/queues/#{URI.encode_uri_component(params[:queue_id].to_s)}",
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            (response.body.to_s.empty? ? nil : Peal::Types::Queue.load(response.body))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Replaces a queue's name, zone, slots and channels: every channel must be connected now, so this is also how a
        # disconnected one is taken out. A slot is a weekday and a time of day (`HH:mm`) in the queue's IANA time zone,
        # each pair once, 100 at most: a time daylight saving skips moves to the moment the clocks jump, and a time it
        # repeats happens once. A queue may be for some of the workspace's channels (`channelIds`, connected ones, 50 at
        # most) and one channel set (`channelSetId`), which a post added to it goes to when it names none. Its name is
        # one no other queue of the workspace has, whatever its case. `isDefault` makes it the workspace's default
        # queue, the one a post added to no queue in particular takes, instead of the one that was. Posts the queue
        # placed keep their times: a slot that changed frees nothing and moves nothing. Saving the default with
        # `isDefault` false, or without `isDefault`, leaves the workspace without one, and a post then sent to the
        # default queue is refused (QueueNotFound): send `isDefault` true to keep it the default. Needs post:update and
        # channel:read.
        #
        # @param request_options [Hash]
        # @param params [Peal::Types::QueueDetails]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :queue_id
        #
        # @example
        #   client.automations.queues.update(
        #     queue_id: "queueId",
        #     channel_ids: %w[019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34 019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45],
        #     is_default: true,
        #     name: "Weekday mornings",
        #     slots: [{
        #       day: "monday",
        #       time: "09:30"
        #     }, {
        #       day: "wednesday",
        #       time: "09:30"
        #     }, {
        #       day: "friday",
        #       time: "11:00"
        #     }],
        #     time_zone: "Europe/London"
        #   )
        #
        # @return [Peal::Types::Queue]
        def update(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          path_param_names = %i[queue_id]
          body_params = params.except(*path_param_names)

          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "PUT",
            path: "api/v1/automations/queues/#{URI.encode_uri_component(params[:queue_id].to_s)}",
            body: Peal::Types::QueueDetails.new(body_params).to_h,
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            (response.body.to_s.empty? ? nil : Peal::Types::Queue.load(response.body))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Deletes a queue. The posts it placed stay scheduled at their times, and no longer name it (`queueId` null).
        # Deleting the default leaves the workspace without one until another is made default. Needs post:update.
        #
        # @param request_options [Hash]
        # @param params [Hash]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :queue_id
        #
        # @example
        #   client.automations.queues.delete(queue_id: "queueId")
        #
        # @return [untyped]
        def delete(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "DELETE",
            path: "api/v1/automations/queues/#{URI.encode_uri_component(params[:queue_id].to_s)}",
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

        # Lists the queue's next `count` slots after now (10 unless given, 50 at most), each with the post that holds
        # it, or null, and `nextFree`, the slot a post added now would take, which may come after them; null with
        # `noRoom` when there is none: the queue has no slot (`noSlots`), or every slot of the next 366 days is taken
        # (`full`). A slot is taken while a post the queue placed is scheduled, awaiting approval or publishing at
        # exactly that instant. The preview holds nothing: the slot is decided when the post is added. Needs post:read.
        #
        # @param request_options [Hash]
        # @param params [Hash]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :queue_id
        # @option params [String, nil] :count
        #
        # @example
        #   client.automations.queues.slots(queue_id: "queueId")
        #
        # @return [Peal::Types::QueuePreview]
        def slots(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          query_params = {}
          query_params["count"] = params[:count] if params.key?(:count)

          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "GET",
            path: "api/v1/automations/queues/#{URI.encode_uri_component(params[:queue_id].to_s)}/slots",
            query: query_params,
            request_options: request_options
          )
          begin
            response = @client.send(request)
          rescue Net::HTTPRequestTimeout
            raise Peal::Errors::TimeoutError
          end
          code = response.code.to_i
          if code.between?(200, 299)
            (response.body.to_s.empty? ? nil : Peal::Types::QueuePreview.load(response.body))
          else
            error_class = Peal::Errors::ResponseError.subclass_for_code(code)
            error_types = {
              401 => Peal::Types::UnauthenticatedEncoded
            }
            error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
            raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
          end
        end

        # Moves the posts that wait in the queue (scheduled or awaiting approval, after now) onto its slots as they are
        # now, after its timetable changed: in the order of their times, the first onto the first free slot, and so on,
        # those moved by hand included; a slot a publishing post holds is skipped. Each move is what moving a post by
        # hand does (a new time, the month's room in the plan, and `post.scheduled` told for a scheduled post), but for
        # approvals: a scheduled post goes through the approval policy as the caller's, and a post that waits for an
        # approval keeps waiting, at its new time, whoever calls, under the request it had (`post.approval_requested` is
        # told with the new time, and nobody is asked again to decide); moving it by hand is how a caller whose posts
        # need no approval schedules it. A post already on its slot is left as it is. Answers how many posts moved, how
        # many were left where they were (on their slots already, scheduled ones when the caller may only ask for posts
        # to go out, or those moved, sent back or cancelled by someone else meanwhile), and how many remain unplaced: it
        # stops, keeping what it moved, at a month the plan has no room in (`stoppedBy` `planLimit`), when no slot is
        # left within 366 days (`full`), or when the queue was saved meanwhile (`changed`); call it again to go on.
        # Called twice, the second call moves nothing. QueueHasNoRoom (`noSlots`) for a queue without slots. Needs
        # post:schedule, or post:create where posts wait for an approval.
        #
        # @param request_options [Hash]
        # @param params [Hash]
        # @option request_options [String] :base_url
        # @option request_options [Hash{String => Object}] :additional_headers
        # @option request_options [Hash{String => Object}] :additional_query_parameters
        # @option request_options [Hash{String => Object}] :additional_body_parameters
        # @option request_options [Integer] :timeout_in_seconds
        # @option params [String] :queue_id
        #
        # @example
        #   client.automations.queues.reshuffle(queue_id: "queueId")
        #
        # @return [Peal::Types::QueueReshuffle]
        def reshuffle(request_options: {}, **params)
          params = Peal::Internal::Types::Utils.normalize_keys(params)
          request = Peal::Internal::JSON::Request.new(
            base_url: request_options[:base_url],
            method: "POST",
            path: "api/v1/automations/queues/#{URI.encode_uri_component(params[:queue_id].to_s)}/reshuffle",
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
            (response.body.to_s.empty? ? nil : Peal::Types::QueueReshuffle.load(response.body))
          else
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
end
