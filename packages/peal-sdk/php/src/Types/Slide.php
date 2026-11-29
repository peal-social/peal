<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * One slide of a slide video: an image, with an optional caption and motion.
 */
class Slide extends JsonSerializableType
{
    /**
     * @var ?string $caption A line shown over the bottom of the slide, white on a dark band, as plain text, 120 characters at most. Left out or blank, none.
     */
    #[JsonProperty('caption')]
    public ?string $caption;

    /**
     * @var string $mediaId The id of a ready JPEG or PNG image of the workspace's library, as `media.list` answers it.
     */
    #[JsonProperty('mediaId')]
    public string $mediaId;

    /**
     * @var ?value-of<SlideMotion> $motion How the slide moves. Left out, `none`.
     */
    #[JsonProperty('motion')]
    public ?string $motion;

    /**
     * @param array{
     *   mediaId: string,
     *   caption?: ?string,
     *   motion?: ?value-of<SlideMotion>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->caption = $values['caption'] ?? null;
        $this->mediaId = $values['mediaId'];
        $this->motion = $values['motion'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
