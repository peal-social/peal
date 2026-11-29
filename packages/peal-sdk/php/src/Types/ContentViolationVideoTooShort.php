<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ContentViolationVideoTooShort extends JsonSerializableType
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
     * @var string $mediaId The id of the image or video it is about.
     */
    #[JsonProperty('mediaId')]
    public string $mediaId;

    /**
     * @var int $durationMs How long the video lasts, in milliseconds.
     */
    #[JsonProperty('durationMs')]
    public int $durationMs;

    /**
     * @var int $minimumMs The shortest the platform takes, in milliseconds.
     */
    #[JsonProperty('minimumMs')]
    public int $minimumMs;

    /**
     * @param array{
     *   channelId: string,
     *   platform: value-of<Platform>,
     *   mediaId: string,
     *   durationMs: int,
     *   minimumMs: int,
     *   part?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->part = $values['part'] ?? null;
        $this->platform = $values['platform'];
        $this->mediaId = $values['mediaId'];
        $this->durationMs = $values['durationMs'];
        $this->minimumMs = $values['minimumMs'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
