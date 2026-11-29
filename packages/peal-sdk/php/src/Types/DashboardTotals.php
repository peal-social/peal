<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The latest counts of a range's posts, added up. Quotes, impressions, clicks, reach and saves are null when no post had any: unknown, never zero. Engagement is likes, reposts, replies and quotes together.
 */
class DashboardTotals extends JsonSerializableType
{
    /**
     * @var ?int $clicks The posts' clicks, added up; null when no post had any.
     */
    #[JsonProperty('clicks')]
    public ?int $clicks;

    /**
     * @var int $engagement Likes, reposts, replies and quotes together.
     */
    #[JsonProperty('engagement')]
    public int $engagement;

    /**
     * @var ?int $impressions The posts' impressions, added up; null when no post had any.
     */
    #[JsonProperty('impressions')]
    public ?int $impressions;

    /**
     * @var int $likes The posts' likes, added up.
     */
    #[JsonProperty('likes')]
    public int $likes;

    /**
     * @var int $posts How many posts went live, counting each channel a post went out on.
     */
    #[JsonProperty('posts')]
    public int $posts;

    /**
     * @var ?int $quotes The posts' quotes, added up; null when no post had any.
     */
    #[JsonProperty('quotes')]
    public ?int $quotes;

    /**
     * @var ?int $reach The posts' reach, added up; null when no post had any.
     */
    #[JsonProperty('reach')]
    public ?int $reach;

    /**
     * @var int $replies The posts' replies, added up.
     */
    #[JsonProperty('replies')]
    public int $replies;

    /**
     * @var int $reposts The posts' reposts, added up.
     */
    #[JsonProperty('reposts')]
    public int $reposts;

    /**
     * @var ?int $saves The posts' saves, added up; null when no post had any.
     */
    #[JsonProperty('saves')]
    public ?int $saves;

    /**
     * @param array{
     *   engagement: int,
     *   likes: int,
     *   posts: int,
     *   replies: int,
     *   reposts: int,
     *   clicks?: ?int,
     *   impressions?: ?int,
     *   quotes?: ?int,
     *   reach?: ?int,
     *   saves?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->clicks = $values['clicks'] ?? null;
        $this->engagement = $values['engagement'];
        $this->impressions = $values['impressions'] ?? null;
        $this->likes = $values['likes'];
        $this->posts = $values['posts'];
        $this->quotes = $values['quotes'] ?? null;
        $this->reach = $values['reach'] ?? null;
        $this->replies = $values['replies'];
        $this->reposts = $values['reposts'];
        $this->saves = $values['saves'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
