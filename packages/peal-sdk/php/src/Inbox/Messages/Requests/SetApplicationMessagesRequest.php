<?php

namespace Peal\Inbox\Messages\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class SetApplicationMessagesRequest extends JsonSerializableType
{
    /**
     * @var bool $allowed `true` lets the application read and answer the direct messages; `false` takes that back.
     */
    #[JsonProperty('allowed')]
    public bool $allowed;

    /**
     * @var string $clientId The application's OAuth client id, 1 to 255 characters.
     */
    #[JsonProperty('clientId')]
    public string $clientId;

    /**
     * @param array{
     *   allowed: bool,
     *   clientId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowed = $values['allowed'];
        $this->clientId = $values['clientId'];
    }
}
