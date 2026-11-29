<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Another account in a conversation, as its platform shows it: its id there, its handle and the name it shows. Peal keeps nothing more of it.
 */
class InboxParticipant extends JsonSerializableType
{
    /**
     * @var ?string $displayName The name the account shows. Null when it shows none.
     */
    #[JsonProperty('displayName')]
    public ?string $displayName;

    /**
     * @var string $handle The account's handle on the platform.
     */
    #[JsonProperty('handle')]
    public string $handle;

    /**
     * @var string $platformId The account's id on the platform.
     */
    #[JsonProperty('platformId')]
    public string $platformId;

    /**
     * @param array{
     *   handle: string,
     *   platformId: string,
     *   displayName?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->displayName = $values['displayName'] ?? null;
        $this->handle = $values['handle'];
        $this->platformId = $values['platformId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
