<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * An application (an OAuth client) the workspace's owner let read and answer its direct messages.
 */
class InboxMessageApplication extends JsonSerializableType
{
    /**
     * @var string $clientId The application's OAuth client id.
     */
    #[JsonProperty('clientId')]
    public string $clientId;

    /**
     * @var DateTime $grantedAt When the owner allowed it, in UTC (ISO 8601).
     */
    #[JsonProperty('grantedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $grantedAt;

    /**
     * @var ?string $grantedBy The user id of the owner who allowed it. Null once their account is closed.
     */
    #[JsonProperty('grantedBy')]
    public ?string $grantedBy;

    /**
     * @param array{
     *   clientId: string,
     *   grantedAt: DateTime,
     *   grantedBy?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->clientId = $values['clientId'];
        $this->grantedAt = $values['grantedAt'];
        $this->grantedBy = $values['grantedBy'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
