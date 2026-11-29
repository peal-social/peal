<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a Mastodon account, on every part of a thread: its status is the post's text. Scheduling needs none of them; a content warning counts in the text's limit.
 */
class MastodonOptions extends JsonSerializableType
{
    /**
     * @var ?string $contentWarning A warning shown before the text, which is folded behind it: one line of 500 characters at most, counted in the text's limit.
     */
    #[JsonProperty('contentWarning')]
    public ?string $contentWarning;

    /**
     * @var ?string $language The language of the text: an ISO 639-1 code, two or three lower-case letters, as "fr". The account's default posting language when left out.
     */
    #[JsonProperty('language')]
    public ?string $language;

    /**
     * @var ?value-of<MastodonQuotePolicy> $quotePolicy Who may quote the post, taken only with `visibility` `public` or `unlisted`. The account's own default when left out. Servers before Mastodon 4.5 ignore it.
     */
    #[JsonProperty('quotePolicy')]
    public ?string $quotePolicy;

    /**
     * @var ?bool $sensitive Marks the post and its media as sensitive. The account's default when left out; a content warning marks it sensitive whatever this says.
     */
    #[JsonProperty('sensitive')]
    public ?bool $sensitive;

    /**
     * @var ?value-of<MastodonVisibility> $visibility Who sees the post. The account's own default when left out.
     */
    #[JsonProperty('visibility')]
    public ?string $visibility;

    /**
     * @param array{
     *   contentWarning?: ?string,
     *   language?: ?string,
     *   quotePolicy?: ?value-of<MastodonQuotePolicy>,
     *   sensitive?: ?bool,
     *   visibility?: ?value-of<MastodonVisibility>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->contentWarning = $values['contentWarning'] ?? null;
        $this->language = $values['language'] ?? null;
        $this->quotePolicy = $values['quotePolicy'] ?? null;
        $this->sensitive = $values['sensitive'] ?? null;
        $this->visibility = $values['visibility'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
