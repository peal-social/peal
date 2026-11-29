<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * An article of the workspace: a post for one of its websites, with a title, a body, an excerpt, tags, categories and a cover.
 */
class Article extends JsonSerializableType
{
    /**
     * @var ?string $authorId The user id of the member who wrote it, or null when an API key did.
     */
    #[JsonProperty('authorId')]
    public ?string $authorId;

    /**
     * @var ArticleBody $body The article's body.
     */
    #[JsonProperty('body')]
    public ArticleBody $body;

    /**
     * @var array<string> $categories The categories' names, as the site shows them.
     */
    #[JsonProperty('categories'), ArrayType(['string'])]
    public array $categories;

    /**
     * @var string $channelId The id of the website's channel.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?string $coverMediaId The id of the image of the library that is the post's featured image, or null.
     */
    #[JsonProperty('coverMediaId')]
    public ?string $coverMediaId;

    /**
     * @var DateTime $createdAt When the article was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?string $excerpt The short summary the site shows with the post, or null.
     */
    #[JsonProperty('excerpt')]
    public ?string $excerpt;

    /**
     * @var string $id The article's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var value-of<ArticleSiteStatus> $siteStatus What the site makes of the article when Peal sends it.
     */
    #[JsonProperty('siteStatus')]
    public string $siteStatus;

    /**
     * @var ArticleState $state Where the article stands.
     */
    #[JsonProperty('state')]
    public ArticleState $state;

    /**
     * @var array<string> $tags The tags' names, as the site shows them.
     */
    #[JsonProperty('tags'), ArrayType(['string'])]
    public array $tags;

    /**
     * @var string $title The article's title.
     */
    #[JsonProperty('title')]
    public string $title;

    /**
     * @var DateTime $updatedAt When the article last changed, in UTC (ISO 8601).
     */
    #[JsonProperty('updatedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $updatedAt;

    /**
     * @param array{
     *   body: ArticleBody,
     *   categories: array<string>,
     *   channelId: string,
     *   createdAt: DateTime,
     *   id: string,
     *   siteStatus: value-of<ArticleSiteStatus>,
     *   state: ArticleState,
     *   tags: array<string>,
     *   title: string,
     *   updatedAt: DateTime,
     *   authorId?: ?string,
     *   coverMediaId?: ?string,
     *   excerpt?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->authorId = $values['authorId'] ?? null;
        $this->body = $values['body'];
        $this->categories = $values['categories'];
        $this->channelId = $values['channelId'];
        $this->coverMediaId = $values['coverMediaId'] ?? null;
        $this->createdAt = $values['createdAt'];
        $this->excerpt = $values['excerpt'] ?? null;
        $this->id = $values['id'];
        $this->siteStatus = $values['siteStatus'];
        $this->state = $values['state'];
        $this->tags = $values['tags'];
        $this->title = $values['title'];
        $this->updatedAt = $values['updatedAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
