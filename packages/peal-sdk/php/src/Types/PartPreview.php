<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a part of a post after its first would be on a channel, counted as the platform counts it.
 */
class PartPreview extends JsonSerializableType
{
    /**
     * @var LimitedCount $hashtags How many hashtags it holds.
     */
    #[JsonProperty('hashtags')]
    public LimitedCount $hashtags;

    /**
     * @var LimitedCount $links How many different links it holds.
     */
    #[JsonProperty('links')]
    public LimitedCount $links;

    /**
     * @var LimitedCount $media How many images and videos the channel receives with it.
     */
    #[JsonProperty('media')]
    public LimitedCount $media;

    /**
     * @var LimitedCount $mentions How many mentions it holds.
     */
    #[JsonProperty('mentions')]
    public LimitedCount $mentions;

    /**
     * @var int $part The part's place, from 1: the place a violation of this part names.
     */
    #[JsonProperty('part')]
    public int $part;

    /**
     * @var string $text The text the channel receives for the part.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @var array<TextCount> $textCounts Its length against each of the platform's limits, one per limit: Bluesky counts graphemes and bytes. None where the format the options choose sends no text.
     */
    #[JsonProperty('textCounts'), ArrayType([TextCount::class])]
    public array $textCounts;

    /**
     * @param array{
     *   hashtags: LimitedCount,
     *   links: LimitedCount,
     *   media: LimitedCount,
     *   mentions: LimitedCount,
     *   part: int,
     *   text: string,
     *   textCounts: array<TextCount>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->hashtags = $values['hashtags'];
        $this->links = $values['links'];
        $this->media = $values['media'];
        $this->mentions = $values['mentions'];
        $this->part = $values['part'];
        $this->text = $values['text'];
        $this->textCounts = $values['textCounts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
