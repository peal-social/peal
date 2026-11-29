# Peal PHP Library

[![php shield](https://img.shields.io/badge/php-packagist-pink)](https://packagist.org/packages/peal-social/peal)

The Peal PHP library provides convenient access to the Peal APIs from PHP.

## Table of Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Environments](#environments)
- [Exception Handling](#exception-handling)
- [Advanced](#advanced)
  - [Custom Client](#custom-client)
  - [Retries](#retries)
  - [Timeouts](#timeouts)
- [Contributing](#contributing)

## Requirements

This SDK requires PHP ^8.1.

## Installation

```sh
composer require peal-social/peal:0.4.0-beta.1
```

The SDKs are in beta until general availability. A beta release may change a method or a type, so this installs one exact version, and your project keeps it until you change it. Releases from 0.4 call the API under `/api/v1`, and 0.1 to 0.3 the API before it, which Peal Cloud stops serving when 0.4.0-beta.1 is published.

## Usage

Instantiate and use the client with the following:

```php
<?php

namespace Example;

use Peal\PealClient;
use Peal\Posts\Requests\NewPost;
use Peal\Types\PostContent;
use Peal\Types\PostPart;
use Peal\Types\MediaAttachment;
use Peal\Types\TextOverride;
use Peal\Types\PostTiming;
use Peal\Types\PostTimingAt;
use DateTime;

$client = new PealClient(
    pealVersion: '2026-11-09',
    token: '<token>',
);
$client->posts->create(
    new NewPost([
        'channelIds' => [
            '019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34',
            '019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45',
        ],
        'content' => new PostContent([
            'followUps' => [
                new PostPart([
                    'delaySeconds' => 1,
                    'media' => [
                        new MediaAttachment([
                            'altText' => 'altText',
                            'mediaId' => 'mediaId',
                        ]),
                    ],
                    'overrides' => [
                        new TextOverride([
                            'channelId' => 'channelId',
                            'text' => 'text',
                        ]),
                    ],
                    'text' => 'text',
                ]),
            ],
            'media' => [
                new MediaAttachment([
                    'altText' => 'A cup of coffee on a wooden counter',
                    'mediaId' => '019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01',
                ]),
            ],
            'overrides' => [
                new TextOverride([
                    'channelId' => 'channelId',
                    'text' => 'text',
                ]),
            ],
            'text' => 'Our winter blend is back on Friday. Come early for a free tasting! #coffee',
        ]),
        'tagIds' => [
            '019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03',
        ],
        'when' => PostTiming::at(new PostTimingAt([
            'at' => new DateTime('2024-01-15T09:30:00Z'),
            'timeZone' => 'timeZone',
        ])),
    ]),
);

```

## Environments

This SDK allows you to configure different environments for API requests.

```php
The SDK defaults to the `Default_` environment. To use a different environment, pass it to the client constructor:

```php
use Peal\PealClient;
use Peal\Environments;

$client = new PealClient(
    token: '<YOUR_TOKEN>',
    options: [
        'baseUrl' => Environments::Staging->value
    ]
);
```

Available environments:
- `Environments::Default_`
```

## Exception Handling

When the API returns a non-success status code (4xx or 5xx response), an exception will be thrown.

```php
use Peal\Exceptions\PealApiException;
use Peal\Exceptions\PealException;

try {
    $response = $client->posts->create(/* ... */);
} catch (PealApiException $e) {
    echo 'API Exception occurred: ' . $e->getMessage() . "\n";
    echo 'Status Code: ' . $e->getCode() . "\n";
    echo 'Response Body: ' . $e->getBody() . "\n";
    // Optionally, rethrow the exception or handle accordingly.
}
```

## Advanced

### Custom Client

This SDK is built to work with any HTTP client that implements the [PSR-18](https://www.php-fig.org/psr/psr-18/) `ClientInterface`.
By default, if no client is provided, the SDK will use `php-http/discovery` to find an installed HTTP client.
However, you can pass your own client that adheres to `ClientInterface`:

```php
use Peal\PealClient;

// Pass any PSR-18 compatible HTTP client implementation.
// For example, using Guzzle:
$customClient = new \GuzzleHttp\Client([
    'timeout' => 5.0,
]);

$client = new PealClient(options: [
    'client' => $customClient
]);

// Or using Symfony HttpClient:
// $customClient = (new \Symfony\Component\HttpClient\Psr18Client())
//     ->withOptions(['timeout' => 5.0]);
//
// $client = new PealClient(options: [
//     'client' => $customClient
// ]);
```

### Retries

The SDK is instrumented with automatic retries with exponential backoff. A request will be retried as long
as the request is deemed retryable and the number of retry attempts has not grown larger than the configured
retry limit (default: 2).

A request is deemed retryable when any of the following HTTP status codes is returned:

- [408](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/408) (Timeout)
- [429](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/429) (Too Many Requests)
- [5XX](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status#server_error_responses) (All server errors, including 500)


Use the `maxRetries` request option to configure this behavior.

```php
$response = $client->posts->create(
    ...,
    options: [
        'maxRetries' => 0 // Override maxRetries at the request level
    ]
);
```

### Timeouts

The SDK does not set a default timeout, so the underlying HTTP client's own default applies. Use the
`timeout` option to configure this behavior.

```php
$response = $client->posts->create(
    ...,
    options: [
        'timeout' => 3.0 // Override timeout at the request level
    ]
);
```

## Contributing

While we value open-source contributions to this SDK, this library is generated programmatically.
Additions made directly to this library would have to be moved over to our generation code,
otherwise they would be overwritten upon the next generated release. Feel free to open a PR as
a proof of concept, but know that we will not be able to merge it as-is. We suggest opening
an issue first to discuss with us!

On the other hand, contributions to the README are always very welcome!
