<?php

namespace Peal\Ads\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class AdSignInCallback extends JsonSerializableType
{
    /**
     * @var ?string $code The `code` the network's page sent back, when the person allowed Peal.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?string $error The `error` the network's page sent back, when the person refused or the sign-in failed.
     */
    #[JsonProperty('error')]
    public ?string $error;

    /**
     * @var string $state The `state` the network's page sent back.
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
