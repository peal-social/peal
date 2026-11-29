<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * An item as a preview reads it, and what the template writes from it.
 */
class FeedPreviewItem extends JsonSerializableType
{
    /**
     * @var ?string $link The item's link, an HTTP(S) address; null when it gives none.
     */
    #[JsonProperty('link')]
    public ?string $link;

    /**
     * @var ?string $picture The address of the item's picture, HTTP(S); null when it gives none.
     */
    #[JsonProperty('picture')]
    public ?string $picture;

    /**
     * @var ?DateTime $publishedAt The date the item gives, in UTC (ISO 8601); null when it gives none.
     */
    #[JsonProperty('publishedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $publishedAt;

    /**
     * @var ?string $summary The item's summary, as plain text; null when it gives none.
     */
    #[JsonProperty('summary')]
    public ?string $summary;

    /**
     * @var ?string $text What a post made from the item would say; null when the template would write nothing.
     */
    #[JsonProperty('text')]
    public ?string $text;

    /**
     * @var ?string $title The item's title; null when it gives none.
     */
    #[JsonProperty('title')]
    public ?string $title;

    /**
     * @param array{
     *   link?: ?string,
     *   picture?: ?string,
     *   publishedAt?: ?DateTime,
     *   summary?: ?string,
     *   text?: ?string,
     *   title?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->link = $values['link'] ?? null;
        $this->picture = $values['picture'] ?? null;
        $this->publishedAt = $values['publishedAt'] ?? null;
        $this->summary = $values['summary'] ?? null;
        $this->text = $values['text'] ?? null;
        $this->title = $values['title'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
