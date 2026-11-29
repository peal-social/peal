# Peal Go Library


The Peal Go library provides convenient access to the Peal APIs from Go.

## Table of Contents

- [Reference](#reference)
- [Usage](#usage)
- [Environments](#environments)
- [Errors](#errors)
- [Request Options](#request-options)
- [Advanced](#advanced)
  - [Additional Body Properties](#additional-body-properties)
  - [Response Headers](#response-headers)
  - [Retries](#retries)
  - [Timeouts](#timeouts)
  - [Explicit Null](#explicit-null)
- [Contributing](#contributing)

## Installation

```sh
go get github.com/peal-social/peal/packages/peal-sdk/go@v0.4.0-beta.1
```

The SDKs are in beta until general availability. A beta release may change a method or a type, so this installs one exact version, and your project keeps it until you change it. Releases from 0.4 call the API under `/api/v1`, and 0.1 to 0.3 the API before it, which Peal Cloud stops serving when 0.4.0-beta.1 is published.

## Reference

A full reference for this library is available [here](./reference.md).

## Usage

Instantiate and use the client with the following:

```go
package example

import (
    context "context"

    peal "github.com/peal-social/peal/packages/peal-sdk/go"
    client "github.com/peal-social/peal/packages/peal-sdk/go/client"
    option "github.com/peal-social/peal/packages/peal-sdk/go/option"
)

func do() error {
    client := client.NewClient(
        option.WithToken(
            "<token>",
        ),
    )
    request := &peal.NewPost{
        ChannelIDs: []string{
            "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
            "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45",
        },
        Content: &peal.PostContent{
            FollowUps: []*peal.PostPart{
                &peal.PostPart{
                    DelaySeconds: 1,
                    Media: []*peal.MediaAttachment{
                        &peal.MediaAttachment{
                            AltText: "altText",
                            MediaID: "mediaId",
                        },
                    },
                    Overrides: []*peal.TextOverride{
                        &peal.TextOverride{
                            ChannelID: "channelId",
                            Text: "text",
                        },
                    },
                    Text: "text",
                },
            },
            Media: []*peal.MediaAttachment{
                &peal.MediaAttachment{
                    AltText: "A cup of coffee on a wooden counter",
                    MediaID: "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01",
                },
            },
            Overrides: []*peal.TextOverride{
                &peal.TextOverride{
                    ChannelID: "channelId",
                    Text: "text",
                },
            },
            Text: "Our winter blend is back on Friday. Come early for a free tasting! #coffee",
        },
        TagIDs: []string{
            "019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03",
        },
        When: &peal.PostTiming{
            At: &peal.PostTimingAt{
                At: peal.MustParseDateTime(
                    "2024-01-15T09:30:00Z",
                ),
                TimeZone: "timeZone",
            },
        },
    }
    _, err := client.Posts.Create(
        context.TODO(),
        request,
    )
    if err != nil {
        return err
    }
    return nil
}
```

## Environments

You can choose between different environments by using the `option.WithBaseURL` option. You can configure any arbitrary base
URL, which is particularly useful in test environments.

```go
client := client.NewClient(
    option.WithBaseURL(peal.Environments.Default),
)
```

## Errors

Structured error types are returned from API calls that return non-success status codes. These errors are compatible
with the `errors.Is` and `errors.As` APIs, so you can access the error like so:

```go
response, err := client.Posts.Create(...)
if err != nil {
    var apiError *core.APIError
    if errors.As(err, &apiError) {
        // Do something with the API error ...
    }
    return err
}
```

## Request Options

A variety of request options are included to adapt the behavior of the library, which includes configuring
authorization tokens, or providing your own instrumented `*http.Client`.

These request options can either be
specified on the client so that they're applied on every request, or for an individual request, like so:

> Providing your own `*http.Client` is recommended. Otherwise, the `http.DefaultClient` will be used,
> and your client will wait indefinitely for a response (unless the per-request, context-based timeout
> is used).

```go
// Specify default options applied on every request.
client := client.NewClient(
    option.WithToken("<YOUR_API_KEY>"),
    option.WithHTTPClient(
        &http.Client{
            Timeout: 5 * time.Second,
        },
    ),
)

// Specify options for an individual request.
response, err := client.Posts.Create(
    ...,
    option.WithToken("<YOUR_API_KEY>"),
)
```

## Advanced

### Additional Body Properties

If you need to send a request body property that isn't part of the generated request type (e.g. an
undocumented or beta field), use the `option.WithBodyProperties` request option. Keys are sent exactly as
provided (use the API's wire-format names), and they override any generated field with the same name. If the
endpoint has no request body, a JSON body is created from the given properties. Body properties are applied to
JSON and form URL encoded request bodies; they are not applied to multipart file upload or raw byte requests.

```go
response, err := client.Posts.Create(
    ...,
    option.WithBodyProperties(map[string]interface{}{
        "custom_field": "custom-value",
    }),
)
```

### Response Headers

You can access the raw HTTP response data by using the `WithRawResponse` field on the client. This is useful
when you need to examine the response headers received from the API call.

```go
response, err := client.Posts.WithRawResponse.Create(...)
if err != nil {
    return err
}
fmt.Printf("Got response headers: %v", response.Header)
fmt.Printf("Got status code: %d", response.StatusCode)
```

### Retries

The SDK is instrumented with automatic retries with exponential backoff. A request will be retried as long
as the request is deemed retryable and the number of retry attempts has not grown larger than the configured
retry limit (default: 2).

A request is deemed retryable when any of the following HTTP status codes is returned:
- [408](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/408) (Timeout)
- [429](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/429) (Too Many Requests)
- [5XX](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status#server_error_responses) (All server errors, including 500)

If the `Retry-After` header is present in the response, the SDK will prioritize respecting its value exactly
over the default exponential backoff.

Use the `option.WithMaxAttempts` option to configure this behavior for the entire client or an individual request:

```go
client := client.NewClient(
    option.WithMaxAttempts(1),
)

response, err := client.Posts.Create(
    ...,
    option.WithMaxAttempts(1),
)
```

### Timeouts

Setting a timeout for each individual request is as simple as using the standard context library. Setting a one second timeout for an individual API call looks like the following:

```go
ctx, cancel := context.WithTimeout(ctx, time.Second)
defer cancel()

response, err := client.Posts.Create(ctx, ...)
```

### Explicit Null

If you want to send the explicit `null` JSON value through an optional parameter, you can use the setters\
that come with every object. Calling a setter method for a property will flip a bit in the `explicitFields`
bitfield for that setter's object; during serialization, any property with a flipped bit will have its
omittable status stripped, so zero or `nil` values will be sent explicitly rather than omitted altogether:

```go
type ExampleRequest struct {
    // An optional string parameter.
    Name *string `json:"name,omitempty" url:"-"`

    // Private bitmask of fields set to an explicit value and therefore not to be omitted
    explicitFields *big.Int `json:"-" url:"-"`
}

request := &ExampleRequest{}
request.SetName(nil)

response, err := client.Posts.Create(ctx, request, ...)
```

## Contributing

While we value open-source contributions to this SDK, this library is generated programmatically.
Additions made directly to this library would have to be moved over to our generation code,
otherwise they would be overwritten upon the next generated release. Feel free to open a PR as
a proof of concept, but know that we will not be able to merge it as-is. We suggest opening
an issue first to discuss with us!

On the other hand, contributions to the README are always very welcome!
