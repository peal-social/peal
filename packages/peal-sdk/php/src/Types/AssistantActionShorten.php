<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class AssistantActionShorten extends JsonSerializableType
{
    /**
     * @var ?bool $media Whether the post shows images or videos: the text is then held to the platform's limit for a caption, where it sets one (Telegram: 1,024 characters rather than 4,096). False when left out.
     */
    #[JsonProperty('media')]
    public ?bool $media;

    /**
     * @var value-of<Platform> $platform The platform whose limits the post must fit.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @param array{
     *   platform: value-of<Platform>,
     *   media?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->media = $values['media'] ?? null;
        $this->platform = $values['platform'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
