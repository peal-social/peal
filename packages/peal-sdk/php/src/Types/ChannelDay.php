<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * One day of a channel: its account as Peal read it that UTC day (followers, the accounts it follows, its posts), the views and reach its platform counted for the day, and what the channel's posts published in the range gained.
 */
class ChannelDay extends JsonSerializableType
{
    /**
     * @var DateTime $date The day: a UTC day, written under the range's calendar day of the same name.
     */
    #[JsonProperty('date'), Date(Date::TYPE_DATE)]
    public DateTime $date;

    /**
     * @var ?int $followers The account's followers, as read that day; null where the platform gives none, or on a day Peal read nothing.
     */
    #[JsonProperty('followers')]
    public ?int $followers;

    /**
     * @var ?int $following How many accounts the account follows, as read that day; null where the platform gives none, or on a day Peal read nothing.
     */
    #[JsonProperty('following')]
    public ?int $following;

    /**
     * @var int $likes The likes the range's posts gained that day; negative when more were taken back.
     */
    #[JsonProperty('likes')]
    public int $likes;

    /**
     * @var ?int $posts The account's posts, as read that day; null where the platform gives none, or on a day Peal read nothing.
     */
    #[JsonProperty('posts')]
    public ?int $posts;

    /**
     * @var int $quotes The quotes the range's posts gained that day; negative when more were taken back.
     */
    #[JsonProperty('quotes')]
    public int $quotes;

    /**
     * @var ?int $reach The reach the platform counted for the day; null where the platform gives none, or on a day Peal read nothing.
     */
    #[JsonProperty('reach')]
    public ?int $reach;

    /**
     * @var int $replies The replies the range's posts gained that day; negative when more were taken back.
     */
    #[JsonProperty('replies')]
    public int $replies;

    /**
     * @var int $reposts The reposts the range's posts gained that day; negative when more were taken back.
     */
    #[JsonProperty('reposts')]
    public int $reposts;

    /**
     * @var ?int $views The views the platform counted for the day; null where the platform gives none, or on a day Peal read nothing.
     */
    #[JsonProperty('views')]
    public ?int $views;

    /**
     * @param array{
     *   date: DateTime,
     *   likes: int,
     *   quotes: int,
     *   replies: int,
     *   reposts: int,
     *   followers?: ?int,
     *   following?: ?int,
     *   posts?: ?int,
     *   reach?: ?int,
     *   views?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->date = $values['date'];
        $this->followers = $values['followers'] ?? null;
        $this->following = $values['following'] ?? null;
        $this->likes = $values['likes'];
        $this->posts = $values['posts'] ?? null;
        $this->quotes = $values['quotes'];
        $this->reach = $values['reach'] ?? null;
        $this->replies = $values['replies'];
        $this->reposts = $values['reposts'];
        $this->views = $values['views'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
