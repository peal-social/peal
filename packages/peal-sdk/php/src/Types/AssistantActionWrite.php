<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class AssistantActionWrite extends JsonSerializableType
{
    /**
     * @var ?value-of<TranslationLanguage> $language The language to write in. Left out, the subject's own language.
     */
    #[JsonProperty('language')]
    public ?string $language;

    /**
     * @var ?bool $media Whether the post shows images or videos: the text is then held to the platform's limit for a caption, where it sets one (Telegram: 1,024 characters rather than 4,096). False when left out.
     */
    #[JsonProperty('media')]
    public ?bool $media;

    /**
     * @var ?value-of<Platform> $platform The platform whose limits the post must fit. Left out, none.
     */
    #[JsonProperty('platform')]
    public ?string $platform;

    /**
     * @var ?value-of<AssistantTone> $tone The tone to write in, when one is wanted.
     */
    #[JsonProperty('tone')]
    public ?string $tone;

    /**
     * @param array{
     *   language?: ?value-of<TranslationLanguage>,
     *   media?: ?bool,
     *   platform?: ?value-of<Platform>,
     *   tone?: ?value-of<AssistantTone>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->language = $values['language'] ?? null;
        $this->media = $values['media'] ?? null;
        $this->platform = $values['platform'] ?? null;
        $this->tone = $values['tone'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
