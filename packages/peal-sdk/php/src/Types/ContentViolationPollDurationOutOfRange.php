<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ContentViolationPollDurationOutOfRange extends JsonSerializableType
{
    /**
     * @var string $channelId The id of the channel it is about.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?int $part The place of the part it is about, from 1 for the first part after the post's own. Left out for the post's first part, and for what is said of the whole post on the channel.
     */
    #[JsonProperty('part')]
    public ?int $part;

    /**
     * @var value-of<Platform> $platform The channel's platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var int $durationMinutes How many minutes the poll stays open.
     */
    #[JsonProperty('durationMinutes')]
    public int $durationMinutes;

    /**
     * @var int $maximumMinutes The longest the platform takes, in minutes.
     */
    #[JsonProperty('maximumMinutes')]
    public int $maximumMinutes;

    /**
     * @var int $minimumMinutes The shortest the platform takes, in minutes.
     */
    #[JsonProperty('minimumMinutes')]
    public int $minimumMinutes;

    /**
     * @param array{
     *   channelId: string,
     *   platform: value-of<Platform>,
     *   durationMinutes: int,
     *   maximumMinutes: int,
     *   minimumMinutes: int,
     *   part?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->part = $values['part'] ?? null;
        $this->platform = $values['platform'];
        $this->durationMinutes = $values['durationMinutes'];
        $this->maximumMinutes = $values['maximumMinutes'];
        $this->minimumMinutes = $values['minimumMinutes'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
