<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A part of a post that follows its first. On a platform with threads it goes out as a reply to the part before it; on one that takes comments, as a comment under the post (`followUps` in the platform's capabilities).
 */
class PostPart extends JsonSerializableType
{
    /**
     * @var int $delaySeconds How many seconds it waits after the part before it went out, from 0 (at once) to 86400 (a day).
     */
    #[JsonProperty('delaySeconds')]
    public int $delaySeconds;

    /**
     * @var array<MediaAttachment> $media The images and videos it shows, in order, 20 at most, each file once.
     */
    #[JsonProperty('media'), ArrayType([MediaAttachment::class])]
    public array $media;

    /**
     * @var array<TextOverride> $overrides The text, and optionally the media, it has instead on some of its channels, one override per channel at most.
     */
    #[JsonProperty('overrides'), ArrayType([TextOverride::class])]
    public array $overrides;

    /**
     * @var string $text Its text, 65536 characters at most: plain text, with mentions and hashtags written as text. Each platform's own limit is checked when the post is scheduled.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   delaySeconds: int,
     *   media: array<MediaAttachment>,
     *   overrides: array<TextOverride>,
     *   text: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->delaySeconds = $values['delaySeconds'];
        $this->media = $values['media'];
        $this->overrides = $values['overrides'];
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
