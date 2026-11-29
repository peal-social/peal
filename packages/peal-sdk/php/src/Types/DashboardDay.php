<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * One day of a dashboard: what the range's posts gained (a count can go down), the followers of the channels Peal had read by then, added up, and the views and reach the platforms counted for the accounts that day (a UTC day), null where none tells them.
 */
class DashboardDay extends JsonSerializableType
{
    /**
     * @var DateTime $date The day, on the range's calendar.
     */
    #[JsonProperty('date'), Date(Date::TYPE_DATE)]
    public DateTime $date;

    /**
     * @var ?int $followers The followers of the channels Peal had read by then, added up; null where it had read none.
     */
    #[JsonProperty('followers')]
    public ?int $followers;

    /**
     * @var int $likes The likes the range's posts gained that day; negative when more were taken back.
     */
    #[JsonProperty('likes')]
    public int $likes;

    /**
     * @var int $quotes The quotes the range's posts gained that day; negative when more were taken back.
     */
    #[JsonProperty('quotes')]
    public int $quotes;

    /**
     * @var ?int $reach The reach the platforms counted for the accounts that UTC day; null where no platform tells it.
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
     * @var ?int $views The views the platforms counted for the accounts that UTC day; null where no platform tells it.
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
     *   reach?: ?int,
     *   views?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->date = $values['date'];
        $this->followers = $values['followers'] ?? null;
        $this->likes = $values['likes'];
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
