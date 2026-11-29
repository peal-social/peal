<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A kind of post whose rules differ from a feed post's on its platform, chosen by the options' `format`: its images and videos, and whether the post's text goes out with it. The text, when sent, is limited as `text` says. A format takes no parts after the first.
 */
class PostFormatCapabilities extends JsonSerializableType
{
    /**
     * @var string $description What the format is, in a sentence, in English.
     */
    #[JsonProperty('description')]
    public string $description;

    /**
     * @var MediaCapabilities $media What a post of this format takes of images and videos.
     */
    #[JsonProperty('media')]
    public MediaCapabilities $media;

    /**
     * @var string $name The format's name, as the platform's options take it in `format`, such as `story`.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var bool $sendsText Whether the post's text goes out with this format. A story is sent without it.
     */
    #[JsonProperty('sendsText')]
    public bool $sendsText;

    /**
     * @param array{
     *   description: string,
     *   media: MediaCapabilities,
     *   name: string,
     *   sendsText: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->description = $values['description'];
        $this->media = $values['media'];
        $this->name = $values['name'];
        $this->sendsText = $values['sendsText'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
