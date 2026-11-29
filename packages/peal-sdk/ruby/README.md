# Peal Ruby Library


The Peal Ruby library provides convenient access to the Peal APIs from Ruby.

## Table of Contents

- [Reference](#reference)
- [Usage](#usage)
- [Environments](#environments)
- [Errors](#errors)
- [Advanced](#advanced)
  - [Retries](#retries)
  - [Timeouts](#timeouts)
  - [Additional Headers](#additional-headers)
  - [Additional Query Parameters](#additional-query-parameters)
  - [Additional Body Properties](#additional-body-properties)
- [Contributing](#contributing)

## Installation

```sh
gem install peal --version 0.4.0.beta.1
```

Or in a Gemfile:

```ruby
gem "peal", "0.4.0.beta.1"
```

The SDKs are in beta until general availability. A beta release may change a method or a type, so this installs one exact version, and your project keeps it until you change it. Releases from 0.4 call the API under `/api/v1`, and 0.1 to 0.3 the API before it, which Peal Cloud stops serving when 0.4.0-beta.1 is published.

## Reference

A full reference for this library is available [here](./reference.md).

## Usage

Instantiate and use the client with the following:

```ruby
require "peal"

client = Peal::Client.new(token: "<token>")

client.posts.create(
  channel_ids: %w[019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34 019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45],
  content: {
    followUps: [{
      delaySeconds: 1,
      media: [{
        altText: "altText",
        mediaId: "mediaId"
      }],
      overrides: [{
        channelId: "channelId",
        text: "text"
      }],
      text: "text"
    }],
    media: [{
      altText: "A cup of coffee on a wooden counter",
      mediaId: "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01"
    }],
    overrides: [{
      channelId: "channelId",
      text: "text"
    }],
    text: "Our winter blend is back on Friday. Come early for a free tasting! #coffee"
  },
  tag_ids: ["019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03"]
)
```

## Environments

This SDK allows you to configure different environments or custom URLs for API requests. You can either use the predefined environments or specify your own custom URL.
### Environments
```ruby
require "peal"

peal = Peal::Client.new(
    base_url: Peal::Environment::DEFAULT
)
```

### Custom URL
```ruby
require "peal"

client = Peal::Client.new(
    base_url: "https://example.com"
)
```

## Errors

Failed API calls will raise errors that can be rescued from granularly.

```ruby
require "peal"

client = Peal::Client.new(
    base_url: "https://example.com"
)

begin
    result = client.posts.create
rescue Peal::Errors::TimeoutError
    puts "API didn't respond before our timeout elapsed"
rescue Peal::Errors::ConnectionError => e
    puts "Could not reach the API (connection refused, reset, DNS or TLS failure): #{e.message}"
rescue Peal::Errors::ServiceUnavailableError
    puts "API returned status 503, is probably overloaded, try again later"
rescue Peal::Errors::ServerError
    puts "API returned some other 5xx status, this is probably a bug"
rescue Peal::Errors::ResponseError => e
    puts "API returned an unexpected status other than 5xx: #{e.code} #{e.message}"
rescue Peal::Errors::ApiError => e
    puts "Some other error occurred when calling the API: #{e.message}"
end
```

## Advanced

### Retries

The SDK is instrumented with automatic retries. A request will be retried as long as the request is deemed
retryable and the number of retry attempts has not grown larger than the configured retry limit (default: 2).

A request is deemed retryable when any of the following HTTP status codes is returned:

- [408](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/408) (Timeout)
- [429](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/429) (Too Many Requests)
- [500](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/500) (Internal Server Error)
- [502](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/502) (Bad Gateway)
- [503](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/503) (Service Unavailable)
- [504](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/504) (Gateway Timeout)
- 521, 522, 524 (Cloudflare origin errors)


Use the `max_retries` option to configure this behavior.

```ruby
require "peal"

client = Peal::Client.new(
    base_url: "https://example.com",
    max_retries: 3  # Configure max retries (default is 2)
)
```

### Timeouts

The SDK defaults to a 60 second timeout. Use the `timeout` option to configure this behavior.

```ruby
require "peal"

# Set the default timeout (in seconds) for every request made by the client.
client = Peal::Client.new(
    base_url: "https://example.com",
    timeout: 30
)

# Override the timeout for an individual request.
response = client.posts.create(
    ...,
    request_options: { timeout_in_seconds: 10 }
)
```

### Additional Headers

If you would like to send additional headers as part of the request, use the `additional_headers` request option.

```ruby
require "peal"

response = client.posts.create(
    ...,
    request_options: {
        additional_headers: {
            "X-Custom-Header" => "custom-value"
        }
    }
)
```

### Additional Query Parameters

If you would like to send additional query parameters as part of the request, use the `additional_query_parameters` request option.

```ruby
require "peal"

response = client.posts.create(
    ...,
    request_options: {
        additional_query_parameters: {
            "custom_param" => "custom-value"
        }
    }
)
```

### Additional Body Properties

If you would like to send additional body properties as part of the request, use the `additional_body_parameters` request option.
Properties are merged into the serialized request body using their API (wire-format) names and override any field the SDK sets with the same name. If the endpoint has no body, one is created from these properties, except for GET and HEAD requests, which are always sent without a body (the properties are ignored).
This applies to JSON and form-urlencoded requests; it is not applied to multipart (file upload) requests.

```ruby
require "peal"

response = client.posts.create(
    ...,
    request_options: {
        additional_body_parameters: {
            "custom_field" => "custom-value"
        }
    }
)
```

## Contributing

While we value open-source contributions to this SDK, this library is generated programmatically.
Additions made directly to this library would have to be moved over to our generation code,
otherwise they would be overwritten upon the next generated release. Feel free to open a PR as
a proof of concept, but know that we will not be able to merge it as-is. We suggest opening
an issue first to discuss with us!

On the other hand, contributions to the README are always very welcome!
