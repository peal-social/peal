<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A part that follows a post on a channel: a reply in its thread, or a comment under it, depending on the platform.
 */
class ReviewedPart extends JsonSerializableType
{
    /**
     * @var int $delaySeconds How many seconds the part waits after the part before it.
     */
    #[JsonProperty('delaySeconds')]
    public int $delaySeconds;

    /**
     * @var array<ReviewedMedia> $media The files the part shows, in order.
     */
    #[JsonProperty('media'), ArrayType([ReviewedMedia::class])]
    public array $media;

    /**
     * @var string $text The part's text.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   delaySeconds: int,
     *   media: array<ReviewedMedia>,
     *   text: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->delaySeconds = $values['delaySeconds'];
        $this->media = $values['media'];
        $this->text = $values['text'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
