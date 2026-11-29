# frozen_string_literal: true

module Peal
  module Approvals
    class Client
      # @param client [Peal::Internal::Http::RawClient]
      #
      # @return [void]
      def initialize(client:)
        @client = client
      end

      # Answers with the workspace's approval policy: which of its posts wait for an approval before they are scheduled.
      # Needs post:read.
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
      #   client.approvals.settings
      #
      # @return [Peal::Types::ReviewSettings]
      def settings(request_options: {}, **_params)
        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "GET",
          path: "api/v1/approvals/settings",
          request_options: request_options
        )
        begin
          response = @client.send(request)
        rescue Net::HTTPRequestTimeout
          raise Peal::Errors::TimeoutError
        end
        code = response.code.to_i
        if code.between?(200, 299)
          (response.body.to_s.empty? ? nil : Peal::Types::ReviewSettings.load(response.body))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Chooses the workspace's approval policy. It applies to posts scheduled from then on: a post already scheduled
      # stays scheduled, and one that waits still waits. Needs organization:update, and is refused to staff acting as a
      # member.
      #
      # @param request_options [Hash]
      # @param params [Peal::Types::ReviewSettings]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      #
      # @example
      #   client.approvals.update_settings(approval_policy: "contributorsAndApplications")
      #
      # @return [Peal::Types::ReviewSettings]
      def update_settings(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "PUT",
          path: "api/v1/approvals/settings",
          body: Peal::Types::ReviewSettings.new(params).to_h,
          request_options: request_options
        )
        begin
          response = @client.send(request)
        rescue Net::HTTPRequestTimeout
          raise Peal::Errors::TimeoutError
        end
        code = response.code.to_i
        if code.between?(200, 299)
          (response.body.to_s.empty? ? nil : Peal::Types::ReviewSettings.load(response.body))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Lists the approvals that wait in the workspace, oldest first, 100 at most. Needs post:read.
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
      #   client.approvals.list
      #
      # @return [Array[Peal::Types::ApprovalRequest]]
      def list(request_options: {}, **_params)
        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "GET",
          path: "api/v1/approvals",
          request_options: request_options
        )
        begin
          response = @client.send(request)
        rescue Net::HTTPRequestTimeout
          raise Peal::Errors::TimeoutError
        end
        code = response.code.to_i
        if code.between?(200, 299)
          Peal::Internal::Types::Utils.coerce(Internal::Types::Array[Peal::Types::ApprovalRequest], (response.body.to_s.empty? ? nil : JSON.parse(response.body, symbolize_names: true)))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Answers with a post's review: its comments, oldest first, and the approvals asked for it and what was decided,
      # newest first. Needs post:read.
      #
      # @param request_options [Hash]
      # @param params [Hash]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      # @option params [String] :post_id
      #
      # @example
      #   client.approvals.get(post_id: "postId")
      #
      # @return [Peal::Types::PostReview]
      def get(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "GET",
          path: "api/v1/approvals/#{URI.encode_uri_component(params[:post_id].to_s)}",
          request_options: request_options
        )
        begin
          response = @client.send(request)
        rescue Net::HTTPRequestTimeout
          raise Peal::Errors::TimeoutError
        end
        code = response.code.to_i
        if code.between?(200, 299)
          (response.body.to_s.empty? ? nil : Peal::Types::PostReview.load(response.body))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Comments on a post, starts a thread about one of its channels or some words of its text there, or answers a
      # thread. The text is kept as plain text, 2000 characters at most, without control characters. Those who follow
      # the post are told. Needs post:create or post:approve, and is refused to staff acting as a member.
      #
      # @param request_options [Hash]
      # @param params [Peal::Approvals::Types::NewComment]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      # @option params [String] :post_id
      #
      # @example
      #   client.approvals.comment(
      #     post_id: "postId",
      #     anchor: {
      #       channelId: "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
      #       selection: {
      #         quote: "winter blend",
      #         start: 8
      #       }
      #     },
      #     text: "Can we say which days it is on sale?"
      #   )
      #
      # @return [Peal::Types::ReviewComment]
      def comment(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request_data = Peal::Approvals::Types::NewComment.new(params).to_h
        non_body_param_names = %w[postId]
        body = request_data.except(*non_body_param_names)

        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "POST",
          path: "api/v1/approvals/#{URI.encode_uri_component(params[:post_id].to_s)}/comments",
          body: body,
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
          (response.body.to_s.empty? ? nil : Peal::Types::ReviewComment.load(response.body))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Resolves the thread a comment started, or reopens it. An answer is not resolved: its thread is (CommentInvalid,
      # `parent`). Needs post:create or post:approve, and is refused to staff acting as a member.
      #
      # @param request_options [Hash]
      # @param params [Peal::Approvals::Types::ResolveApprovalsRequest]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      # @option params [String] :post_id
      # @option params [String] :comment_id
      #
      # @example
      #   client.approvals.resolve(
      #     post_id: "postId",
      #     comment_id: "commentId",
      #     resolved: true
      #   )
      #
      # @return [Peal::Types::ReviewComment]
      def resolve(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request_data = Peal::Approvals::Types::ResolveApprovalsRequest.new(params).to_h
        non_body_param_names = %w[postId commentId]
        body = request_data.except(*non_body_param_names)

        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "PATCH",
          path: "api/v1/approvals/#{URI.encode_uri_component(params[:post_id].to_s)}/comments/#{URI.encode_uri_component(params[:comment_id].to_s)}",
          body: body,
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
          (response.body.to_s.empty? ? nil : Peal::Types::ReviewComment.load(response.body))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Approves a post that waits for an approval, as the reviewer was shown it: send the `id` and the `subjectHash` of
      # the approval that waits, as the post's review or the list of approvals gave them. When the post was asked again
      # or says something else since, nothing is approved (ApprovalChanged): read it again. It is scheduled for the time
      # it was asked for, and its job starts. Approved after that time (beyond a minute), nothing is published late: the
      # post goes back to draft, still approved, and `late` is true; scheduling it again needs no new approval while it
      # says the same. Recorded with who approved and when. In a workspace that holds more channels or members than its
      # plan allows, which schedules nothing, nothing is approved (PlanLimitReached) and the post keeps waiting. Needs
      # post:approve, and is refused to staff acting as a member.
      #
      # @param request_options [Hash]
      # @param params [Peal::Approvals::Types::ApprovalDecision]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      # @option params [String] :post_id
      #
      # @example
      #   client.approvals.approve(
      #     post_id: "postId",
      #     approval_id: "019a4c60-6b7c-7e9b-9f0a-4b9c1d6e2f8a",
      #     subject_hash: "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3b5d7f9e0a2c4b6d8f1e"
      #   )
      #
      # @return [Peal::Types::ApprovalOutcome]
      def approve(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request_data = Peal::Approvals::Types::ApprovalDecision.new(params).to_h
        non_body_param_names = %w[postId]
        body = request_data.except(*non_body_param_names)

        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "POST",
          path: "api/v1/approvals/#{URI.encode_uri_component(params[:post_id].to_s)}/approve",
          body: body,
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
          (response.body.to_s.empty? ? nil : Peal::Types::ApprovalOutcome.load(response.body))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Sends a post that waits for an approval back to draft, with a comment that says what to change, and the `id` and
      # `subjectHash` of the approval it refuses, as for approving. Its author and whoever asked are told. Needs
      # post:approve, and is refused to staff acting as a member.
      #
      # @param request_options [Hash]
      # @param params [Peal::Approvals::Types::ChangesRequest]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      # @option params [String] :post_id
      #
      # @example
      #   client.approvals.request_changes(
      #     post_id: "postId",
      #     approval_id: "019a4c60-6b7c-7e9b-9f0a-4b9c1d6e2f8a",
      #     subject_hash: "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3b5d7f9e0a2c4b6d8f1e",
      #     comment: "Please add the opening hours to the last line."
      #   )
      #
      # @return [Peal::Types::ChangesOutcome]
      def request_changes(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request_data = Peal::Approvals::Types::ChangesRequest.new(params).to_h
        non_body_param_names = %w[postId]
        body = request_data.except(*non_body_param_names)

        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "POST",
          path: "api/v1/approvals/#{URI.encode_uri_component(params[:post_id].to_s)}/request-changes",
          body: body,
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
          (response.body.to_s.empty? ? nil : Peal::Types::ChangesOutcome.load(response.body))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Lists a post's review links, newest first, ended ones included. No token is shown: a link's address is told
      # once, when it is made. Needs post:read.
      #
      # @param request_options [Hash]
      # @param params [Hash]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      # @option params [String] :post_id
      #
      # @example
      #   client.approvals.list_links(post_id: "postId")
      #
      # @return [Array[Peal::Types::ReviewLink]]
      def list_links(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "GET",
          path: "api/v1/approvals/#{URI.encode_uri_component(params[:post_id].to_s)}/links",
          request_options: request_options
        )
        begin
          response = @client.send(request)
        rescue Net::HTTPRequestTimeout
          raise Peal::Errors::TimeoutError
        end
        code = response.code.to_i
        if code.between?(200, 299)
          Peal::Internal::Types::Utils.coerce(Internal::Types::Array[Peal::Types::ReviewLink], (response.body.to_s.empty? ? nil : JSON.parse(response.body, symbolize_names: true)))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Makes a link that shows a draft, a post that waits for an approval or a scheduled post to whoever holds it,
      # without an account: the post as each channel will receive it, and nothing else of the workspace. It lets them
      # view, comment, or approve, and works 14 days unless `expiresInHours` says otherwise (90 days at most), until it
      # is revoked, or the post is published, cancelled or deleted. A post has 20 working links at most. The answer
      # holds the link's address, which is not shown again. Needs post:approve, and is refused to staff acting as a
      # member. A link that lets its holders approve is made in the web app only: an API key or an OAuth client is
      # refused one, as it would approve its own posts with it.
      #
      # @param request_options [Hash]
      # @param params [Peal::Approvals::Types::NewReviewLink]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      # @option params [String] :post_id
      #
      # @example
      #   client.approvals.create_link(
      #     post_id: "postId",
      #     access: "comment",
      #     expires_in_hours: 336
      #   )
      #
      # @return [Peal::Types::CreatedReviewLink]
      def create_link(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request_data = Peal::Approvals::Types::NewReviewLink.new(params).to_h
        non_body_param_names = %w[postId]
        body = request_data.except(*non_body_param_names)

        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "POST",
          path: "api/v1/approvals/#{URI.encode_uri_component(params[:post_id].to_s)}/links",
          body: body,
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
          (response.body.to_s.empty? ? nil : Peal::Types::CreatedReviewLink.load(response.body))
        else
          error_class = Peal::Errors::ResponseError.subclass_for_code(code)
          error_types = {
            401 => Peal::Types::UnauthenticatedEncoded
          }
          error_body = Peal::Errors::ResponseError.load_error_body(code, response.body, error_types)
          raise error_class.new(response.body, code: code, body: error_body, headers: response.to_hash)
        end
      end

      # Ends a review link at once: whoever opens it is told it was revoked. Needs post:approve, and is refused to staff
      # acting as a member.
      #
      # @param request_options [Hash]
      # @param params [Hash]
      # @option request_options [String] :base_url
      # @option request_options [Hash{String => Object}] :additional_headers
      # @option request_options [Hash{String => Object}] :additional_query_parameters
      # @option request_options [Hash{String => Object}] :additional_body_parameters
      # @option request_options [Integer] :timeout_in_seconds
      # @option params [String] :link_id
      #
      # @example
      #   client.approvals.revoke_link(link_id: "linkId")
      #
      # @return [Peal::Types::ReviewLink]
      def revoke_link(request_options: {}, **params)
        params = Peal::Internal::Types::Utils.normalize_keys(params)
        request = Peal::Internal::JSON::Request.new(
          base_url: request_options[:base_url],
          method: "DELETE",
          path: "api/v1/approvals/links/#{URI.encode_uri_component(params[:link_id].to_s)}",
          request_options: request_options
        )
        begin
          response = @client.send(request)
        rescue Net::HTTPRequestTimeout
          raise Peal::Errors::TimeoutError
        end
        code = response.code.to_i
        if code.between?(200, 299)
          (response.body.to_s.empty? ? nil : Peal::Types::ReviewLink.load(response.body))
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
