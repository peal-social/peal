<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A sign-in to an ad network, started: the network's page where the member allows Peal.
 */
class AdSignIn extends JsonSerializableType
{
    /**
     * @var string $authorizationUrl The network's page to send the member's browser to.
     */
    #[JsonProperty('authorizationUrl')]
    public string $authorizationUrl;

    /**
     * @param array{
     *   authorizationUrl: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->authorizationUrl = $values['authorizationUrl'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
