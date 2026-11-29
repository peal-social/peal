<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ContentViolationPollChoiceLength extends JsonSerializableType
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
     * @var int $choice The choice's place, from 1.
     */
    #[JsonProperty('choice')]
    public int $choice;

    /**
     * @var int $length Its length, counted in `unit`.
     */
    #[JsonProperty('length')]
    public int $length;

    /**
     * @var int $maximum The most the platform takes, counted in `unit`.
     */
    #[JsonProperty('maximum')]
    public int $maximum;

    /**
     * @var value-of<TextUnit> $unit What is counted.
     */
    #[JsonProperty('unit')]
    public string $unit;

    /**
     * @param array{
     *   channelId: string,
     *   platform: value-of<Platform>,
     *   choice: int,
     *   length: int,
     *   maximum: int,
     *   unit: value-of<TextUnit>,
     *   part?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->part = $values['part'] ?? null;
        $this->platform = $values['platform'];
        $this->choice = $values['choice'];
        $this->length = $values['length'];
        $this->maximum = $values['maximum'];
        $this->unit = $values['unit'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
