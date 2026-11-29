<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * A rule that makes a post repeat: a new post from a source post at an interval, until a count or a day, with text variants taken in turn.
 */
class RecyclingRule extends JsonSerializableType
{
    /**
     * @var DateTime $anchorAt The source's time, in UTC (ISO 8601). Every due time counts from it, so moving the source does not move them.
     */
    #[JsonProperty('anchorAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $anchorAt;

    /**
     * @var array<RecyclingComing> $coming The next 3 posts it will make at most, with the variant each says; empty once it ended.
     */
    #[JsonProperty('coming'), ArrayType([RecyclingComing::class])]
    public array $coming;

    /**
     * @var ?int $count How many posts it makes in all, the source counted; null for no count. A rule makes 100 at most.
     */
    #[JsonProperty('count')]
    public ?int $count;

    /**
     * @var DateTime $createdAt When the rule was started, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?value-of<RecyclingEndReason> $endedReason Why it ended; null unless it did.
     */
    #[JsonProperty('endedReason')]
    public ?string $endedReason;

    /**
     * @var RecyclingInterval $every How long it waits from one post to the next.
     */
    #[JsonProperty('every')]
    public RecyclingInterval $every;

    /**
     * @var string $id The rule's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var DateTime $lastDueAt The time its latest post had, in UTC (ISO 8601). The next post is made once it has passed.
     */
    #[JsonProperty('lastDueAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $lastDueAt;

    /**
     * @var int $made How many posts it has made, the source counted.
     */
    #[JsonProperty('made')]
    public int $made;

    /**
     * @var ?DateTime $nextDueAt When its next post goes out, or from when it takes the queue's first free slot, in UTC (ISO 8601); null once it ended.
     */
    #[JsonProperty('nextDueAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $nextDueAt;

    /**
     * @var ?string $queueId The id of the queue it places its posts on; null when each goes out at its due time.
     */
    #[JsonProperty('queueId')]
    public ?string $queueId;

    /**
     * @var string $sourcePostId The id of the post it repeats.
     */
    #[JsonProperty('sourcePostId')]
    public string $sourcePostId;

    /**
     * @var ?string $startedBy The id of the member who started it; null for an API key, or once they left Peal.
     */
    #[JsonProperty('startedBy')]
    public ?string $startedBy;

    /**
     * @var PostOrigin $startedVia How it was started: in the web app, with an API key or through an application. Its posts act as that, as it is when each is made.
     */
    #[JsonProperty('startedVia')]
    public PostOrigin $startedVia;

    /**
     * @var value-of<RecyclingStatus> $status Whether the rule makes posts, or why not.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var string $timeZone The IANA time zone its wall-clock times are read in: the source's.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @var ?DateTime $until The last day it makes a post on, in its time zone; null for none.
     */
    #[JsonProperty('until'), Date(Date::TYPE_DATE)]
    public ?DateTime $until;

    /**
     * @var array<RecyclingRuleVariantsItem> $variants The texts its posts take turns with: the source's text, then each variant in turn, then the source's again. Empty for none.
     */
    #[JsonProperty('variants'), ArrayType([RecyclingRuleVariantsItem::class])]
    public array $variants;

    /**
     * @param array{
     *   anchorAt: DateTime,
     *   coming: array<RecyclingComing>,
     *   createdAt: DateTime,
     *   every: RecyclingInterval,
     *   id: string,
     *   lastDueAt: DateTime,
     *   made: int,
     *   sourcePostId: string,
     *   startedVia: PostOrigin,
     *   status: value-of<RecyclingStatus>,
     *   timeZone: string,
     *   variants: array<RecyclingRuleVariantsItem>,
     *   count?: ?int,
     *   endedReason?: ?value-of<RecyclingEndReason>,
     *   nextDueAt?: ?DateTime,
     *   queueId?: ?string,
     *   startedBy?: ?string,
     *   until?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->anchorAt = $values['anchorAt'];
        $this->coming = $values['coming'];
        $this->count = $values['count'] ?? null;
        $this->createdAt = $values['createdAt'];
        $this->endedReason = $values['endedReason'] ?? null;
        $this->every = $values['every'];
        $this->id = $values['id'];
        $this->lastDueAt = $values['lastDueAt'];
        $this->made = $values['made'];
        $this->nextDueAt = $values['nextDueAt'] ?? null;
        $this->queueId = $values['queueId'] ?? null;
        $this->sourcePostId = $values['sourcePostId'];
        $this->startedBy = $values['startedBy'] ?? null;
        $this->startedVia = $values['startedVia'];
        $this->status = $values['status'];
        $this->timeZone = $values['timeZone'];
        $this->until = $values['until'] ?? null;
        $this->variants = $values['variants'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
