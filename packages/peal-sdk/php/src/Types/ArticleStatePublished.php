<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

class ArticleStatePublished extends JsonSerializableType
{
    /**
     * @var DateTime $scheduledAt When Peal sends the article, in UTC (ISO 8601).
     */
    #[JsonProperty('scheduledAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $scheduledAt;

    /**
     * @var string $timeZone The IANA time zone the article is scheduled in.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @var ?DateTime $editedAt When Peal last sent it to the site again, in UTC (ISO 8601), or null.
     */
    #[JsonProperty('editedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $editedAt;

    /**
     * @var ?string $permalink The post's address on the site, or null when the site gave none.
     */
    #[JsonProperty('permalink')]
    public ?string $permalink;

    /**
     * @var string $platformPostId The post's id on the site.
     */
    #[JsonProperty('platformPostId')]
    public string $platformPostId;

    /**
     * @var DateTime $publishedAt When it was published, in UTC (ISO 8601).
     */
    #[JsonProperty('publishedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $publishedAt;

    /**
     * @var ?DateTime $removedAt When Peal moved it to the site's trash, in UTC (ISO 8601), or null.
     */
    #[JsonProperty('removedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $removedAt;

    /**
     * @param array{
     *   scheduledAt: DateTime,
     *   timeZone: string,
     *   platformPostId: string,
     *   publishedAt: DateTime,
     *   editedAt?: ?DateTime,
     *   permalink?: ?string,
     *   removedAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->scheduledAt = $values['scheduledAt'];
        $this->timeZone = $values['timeZone'];
        $this->editedAt = $values['editedAt'] ?? null;
        $this->permalink = $values['permalink'] ?? null;
        $this->platformPostId = $values['platformPostId'];
        $this->publishedAt = $values['publishedAt'];
        $this->removedAt = $values['removedAt'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
