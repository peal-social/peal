<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a platform takes of a post's text. A count that is null is one Peal does not check, and the platform may still refuse the post.
 */
class TextCapabilities extends JsonSerializableType
{
    /**
     * @var array<string> $forbiddenCharacters Characters the platform refuses anywhere in the text.
     */
    #[JsonProperty('forbiddenCharacters'), ArrayType(['string'])]
    public array $forbiddenCharacters;

    /**
     * @var array<TextLimit> $limits The limits on the text. Every one applies, the last one being Peal's own.
     */
    #[JsonProperty('limits'), ArrayType([TextLimit::class])]
    public array $limits;

    /**
     * @var ?array<TextLimit> $limitsWithMedia The limits on a part's text when the part shows media (a caption), in place of `limits`, the last one being Peal's own. Left out where `limits` apply with media too.
     */
    #[JsonProperty('limitsWithMedia'), ArrayType([TextLimit::class])]
    public ?array $limitsWithMedia;

    /**
     * @var ?int $maxHashtags The most hashtags the text may hold. Null when Peal does not check it.
     */
    #[JsonProperty('maxHashtags')]
    public ?int $maxHashtags;

    /**
     * @var ?int $maxLinks The most different links the text may hold: the same link twice counts once. Null when Peal does not check it.
     */
    #[JsonProperty('maxLinks')]
    public ?int $maxLinks;

    /**
     * @var ?int $maxMentions The most mentions the text may hold. Null when Peal does not check it.
     */
    #[JsonProperty('maxMentions')]
    public ?int $maxMentions;

    /**
     * @param array{
     *   forbiddenCharacters: array<string>,
     *   limits: array<TextLimit>,
     *   limitsWithMedia?: ?array<TextLimit>,
     *   maxHashtags?: ?int,
     *   maxLinks?: ?int,
     *   maxMentions?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->forbiddenCharacters = $values['forbiddenCharacters'];
        $this->limits = $values['limits'];
        $this->limitsWithMedia = $values['limitsWithMedia'] ?? null;
        $this->maxHashtags = $values['maxHashtags'] ?? null;
        $this->maxLinks = $values['maxLinks'] ?? null;
        $this->maxMentions = $values['maxMentions'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
