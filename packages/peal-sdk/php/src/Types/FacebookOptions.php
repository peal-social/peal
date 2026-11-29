<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a Facebook Page: its text is the post's text, except on a story, which is sent without it. Scheduling needs none of them; `format` makes it a `story` or a `reel`; `videoTitle` is for a post of a video or a reel.
 */
class FacebookOptions extends JsonSerializableType
{
    /**
     * @var ?value-of<FacebookFormat> $format `story`: one image or video, shown for 24 hours, sent without the post's text. `reel`: one vertical video. A feed post when left out or `feed`.
     */
    #[JsonProperty('format')]
    public ?string $format;

    /**
     * @var ?string $videoTitle A video's title, on one line, 255 characters at most: for a post of a video or a reel only.
     */
    #[JsonProperty('videoTitle')]
    public ?string $videoTitle;

    /**
     * @param array{
     *   format?: ?value-of<FacebookFormat>,
     *   videoTitle?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->format = $values['format'] ?? null;
        $this->videoTitle = $values['videoTitle'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
