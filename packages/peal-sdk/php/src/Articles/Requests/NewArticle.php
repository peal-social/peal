<?php

namespace Peal\Articles\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\ArticleBody;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use Peal\Types\ArticleSiteStatus;
use Peal\Types\ArticleTime;

class NewArticle extends JsonSerializableType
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
     * @var string $channelId The id of the website's channel, as `channels.list` answers it: a channel connected with `connectSite`.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?ArticleTime $schedule When to send it: given, the article is scheduled at once; left out, it is a draft.
     */
    #[JsonProperty('schedule')]
    public ?ArticleTime $schedule;

    /**
     * @param array{
     *   body: ArticleBody,
     *   title: string,
     *   channelId: string,
     *   categories?: ?array<string>,
     *   coverMediaId?: ?string,
     *   excerpt?: ?string,
     *   siteStatus?: ?value-of<ArticleSiteStatus>,
     *   tags?: ?array<string>,
     *   schedule?: ?ArticleTime,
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
        $this->channelId = $values['channelId'];
        $this->schedule = $values['schedule'] ?? null;
    }
}
