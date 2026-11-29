<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ContentViolationSideOutOfRange extends JsonSerializableType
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
     * @var int $height The file's height, in pixels.
     */
    #[JsonProperty('height')]
    public int $height;

    /**
     * @var int $width The file's width, in pixels.
     */
    #[JsonProperty('width')]
    public int $width;

    /**
     * @var int $maximum The longest side the platform takes, in pixels.
     */
    #[JsonProperty('maximum')]
    public int $maximum;

    /**
     * @var int $minimum The shortest side the platform takes, in pixels.
     */
    #[JsonProperty('minimum')]
    public int $minimum;

    /**
     * @param array{
     *   channelId: string,
     *   platform: value-of<Platform>,
     *   mediaId: string,
     *   height: int,
     *   width: int,
     *   maximum: int,
     *   minimum: int,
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
        $this->height = $values['height'];
        $this->width = $values['width'];
        $this->maximum = $values['maximum'];
        $this->minimum = $values['minimum'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
