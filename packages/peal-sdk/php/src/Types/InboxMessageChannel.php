<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A channel whose direct messages its workspace turned on.
 */
class InboxMessageChannel extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var DateTime $enabledAt When a member turned the channel's direct messages on, in UTC (ISO 8601).
     */
    #[JsonProperty('enabledAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $enabledAt;

    /**
     * @var ?string $enabledBy The user id of the member who turned them on. Null once their account is closed.
     */
    #[JsonProperty('enabledBy')]
    public ?string $enabledBy;

    /**
     * @param array{
     *   channelId: string,
     *   enabledAt: DateTime,
     *   enabledBy?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->enabledAt = $values['enabledAt'];
        $this->enabledBy = $values['enabledBy'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
