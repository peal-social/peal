<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Where to send the browser to sign in to the platform. The platform sends it back to the web app's callback page, which completes the connection.
 */
class Authorization extends JsonSerializableType
{
    /**
     * @var string $authorizationUrl The platform's sign-in page, where the browser goes next. The platform sends it back to the web app's callback page.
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
