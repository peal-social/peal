<?php

namespace Peal\Channels\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class SiteSignInCallback extends JsonSerializableType
{
    /**
     * @var ?string $code The `code` query parameter the platform added, when the sign-in went through. 2048 characters at most.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?string $error The `error` query parameter the platform added, when the sign-in did not go through. 256 characters at most.
     */
    #[JsonProperty('error')]
    public ?string $error;

    /**
     * @var string $state The `state` query parameter, which names the sign-in. 1 to 256 characters.
     */
    #[JsonProperty('state')]
    public string $state;

    /**
     * @param array{
     *   state: string,
     *   code?: ?string,
     *   error?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->error = $values['error'] ?? null;
        $this->state = $values['state'];
    }
}
