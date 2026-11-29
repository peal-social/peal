<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ContentViolationMediaTotalTooLarge extends JsonSerializableType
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
     * @var int $maximum The most the platform takes for the part's files together, in bytes.
     */
    #[JsonProperty('maximum')]
    public int $maximum;

    /**
     * @var int $total The part's files together, in bytes.
     */
    #[JsonProperty('total')]
    public int $total;

    /**
     * @param array{
     *   channelId: string,
     *   platform: value-of<Platform>,
     *   maximum: int,
     *   total: int,
     *   part?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->part = $values['part'] ?? null;
        $this->platform = $values['platform'];
        $this->maximum = $values['maximum'];
        $this->total = $values['total'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
