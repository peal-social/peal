<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What an article says, and how it lands on the site.
 */
class ArticleInput extends JsonSerializableType
{
    /**
     * @var ArticleBody $body The article's body.
     */
    #[JsonProperty('body')]
    public ArticleBody $body;

    /**
     * @var ?array<string> $categories The categories' names, as the site shows them: 20 at most, of 200 characters each. The site finds each whatever its case, or makes it (a category, when the account may manage them).
     */
    #[JsonProperty('categories'), ArrayType(['string'])]
    public ?array $categories;

    /**
     * @var ?string $coverMediaId The id of an image of the workspace's library, the post's featured image on the site. Null or left out, none.
     */
    #[JsonProperty('coverMediaId')]
    public ?string $coverMediaId;

    /**
     * @var ?string $excerpt A short summary the site shows with the post, as plain text, 1000 characters at most. Null or left out, none.
     */
    #[JsonProperty('excerpt')]
    public ?string $excerpt;

    /**
     * @var ?value-of<ArticleSiteStatus> $siteStatus What the site makes of the article when Peal sends it. `publish` when left out.
     */
    #[JsonProperty('siteStatus')]
    public ?string $siteStatus;

    /**
     * @var ?array<string> $tags The tags' names, as the site shows them: 20 at most, of 200 characters each, within what the site takes. The site finds each whatever its case, or makes it.
     */
    #[JsonProperty('tags'), ArrayType(['string'])]
    public ?array $tags;

    /**
     * @var string $title The article's title, as plain text, 500 characters at most, or fewer when the site takes fewer. It may be blank while a draft.
     */
    #[JsonProperty('title')]
    public string $title;

    /**
     * @param array{
     *   body: ArticleBody,
     *   title: string,
     *   categories?: ?array<string>,
     *   coverMediaId?: ?string,
     *   excerpt?: ?string,
     *   siteStatus?: ?value-of<ArticleSiteStatus>,
     *   tags?: ?array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->body = $values['body'];
        $this->categories = $values['categories'] ?? null;
        $this->coverMediaId = $values['coverMediaId'] ?? null;
        $this->excerpt = $values['excerpt'] ?? null;
        $this->siteStatus = $values['siteStatus'] ?? null;
        $this->tags = $values['tags'] ?? null;
        $this->title = $values['title'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
