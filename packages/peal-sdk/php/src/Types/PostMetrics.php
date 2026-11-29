<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A post's counts on its platform. A count the platform does not tell is null: unknown, never zero.
 */
class PostMetrics extends JsonSerializableType
{
    /**
     * @var ?int $clicks Clicks on the post; null where the platform does not tell it, which is not zero.
     */
    #[JsonProperty('clicks')]
    public ?int $clicks;

    /**
     * @var ?int $impressions How many times the post was shown. Neither Mastodon nor Bluesky tells it; null where the platform does not tell it, which is not zero.
     */
    #[JsonProperty('impressions')]
    public ?int $impressions;

    /**
     * @var int $likes Likes: Mastodon's favourites, Pinterest's reactions.
     */
    #[JsonProperty('likes')]
    public int $likes;

    /**
     * @var ?int $quotes How many posts quote the post. Mastodon counts them from version 4.5; null where the platform does not tell it, which is not zero.
     */
    #[JsonProperty('quotes')]
    public ?int $quotes;

    /**
     * @var ?int $reach How many accounts saw the post; null where the platform does not tell it, which is not zero.
     */
    #[JsonProperty('reach')]
    public ?int $reach;

    /**
     * @var int $replies Replies to the post.
     */
    #[JsonProperty('replies')]
    public int $replies;

    /**
     * @var int $reposts Reposts: Mastodon's boosts, Pinterest's saves.
     */
    #[JsonProperty('reposts')]
    public int $reposts;

    /**
     * @var ?int $saves Saves (bookmarks); null where the platform does not tell it, which is not zero.
     */
    #[JsonProperty('saves')]
    public ?int $saves;

    /**
     * @param array{
     *   likes: int,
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
        $this->impressions = $values['impressions'] ?? null;
        $this->likes = $values['likes'];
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
