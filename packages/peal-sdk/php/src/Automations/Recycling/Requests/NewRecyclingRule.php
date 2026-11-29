<?php

namespace Peal\Automations\Recycling\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\RecyclingInterval;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Types\RecyclingVariant;
use Peal\Core\Types\ArrayType;

class NewRecyclingRule extends JsonSerializableType
{
    /**
     * @var ?int $count How many posts it makes in all, the source counted: from 2 to 100. Left out, the rule ends on `until`, or after 100 posts.
     */
    #[JsonProperty('count')]
    public ?int $count;

    /**
     * @var RecyclingInterval $every How long it waits from one post to the next.
     */
    #[JsonProperty('every')]
    public RecyclingInterval $every;

    /**
     * @var string $postId The id of the post to repeat: scheduled, publishing or already out.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var ?string $queueId The id of the queue it places its posts on, at its first free slot from each due time. Left out, each post goes out at its due time.
     */
    #[JsonProperty('queueId')]
    public ?string $queueId;

    /**
     * @var ?DateTime $until The last day it makes a post on, as YYYY-MM-DD in the source's time zone.
     */
    #[JsonProperty('until'), Date(Date::TYPE_DATE)]
    public ?DateTime $until;

    /**
     * @var ?array<RecyclingVariant> $variants The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. None when left out.
     */
    #[JsonProperty('variants'), ArrayType([RecyclingVariant::class])]
    public ?array $variants;

    /**
     * @param array{
     *   every: RecyclingInterval,
     *   postId: string,
     *   count?: ?int,
     *   queueId?: ?string,
     *   until?: ?DateTime,
     *   variants?: ?array<RecyclingVariant>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->count = $values['count'] ?? null;
        $this->every = $values['every'];
        $this->postId = $values['postId'];
        $this->queueId = $values['queueId'] ?? null;
        $this->until = $values['until'] ?? null;
        $this->variants = $values['variants'] ?? null;
    }
}
