<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ContentViolationAltTextTooLong extends JsonSerializableType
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
     * @var int $length Its length, in code points.
     */
    #[JsonProperty('length')]
    public int $length;

    /**
     * @var int $maximum The most the platform takes, in code points.
     */
    #[JsonProperty('maximum')]
    public int $maximum;

    /**
     * @param array{
     *   channelId: string,
     *   platform: value-of<Platform>,
     *   mediaId: string,
     *   length: int,
     *   maximum: int,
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
        $this->length = $values['length'];
        $this->maximum = $values['maximum'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
