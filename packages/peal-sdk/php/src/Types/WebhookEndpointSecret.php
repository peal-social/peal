<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A webhook endpoint with its signing secret, answered once, when the endpoint is created or its secret rotated.
 */
class WebhookEndpointSecret extends JsonSerializableType
{
    /**
     * @var WebhookEndpoint $endpoint The endpoint.
     */
    #[JsonProperty('endpoint')]
    public WebhookEndpoint $endpoint;

    /**
     * @var string $secret The signing secret (`whsec_…`), shown this once: verify each delivery's `webhook-signature` with it.
     */
    #[JsonProperty('secret')]
    public string $secret;

    /**
     * @param array{
     *   endpoint: WebhookEndpoint,
     *   secret: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->endpoint = $values['endpoint'];
        $this->secret = $values['secret'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
