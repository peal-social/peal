<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * What a range's posts gained on one of its days: likes, reposts, replies and quotes. A count can go down, when people take a like back.
 */
class EngagementDay extends JsonSerializableType
{
    /**
     * @var DateTime $date The day, on the range's calendar.
     */
    #[JsonProperty('date'), Date(Date::TYPE_DATE)]
    public DateTime $date;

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
     * @param array{
     *   date: DateTime,
     *   likes: int,
     *   quotes: int,
     *   replies: int,
     *   reposts: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->date = $values['date'];
        $this->likes = $values['likes'];
        $this->quotes = $values['quotes'];
        $this->replies = $values['replies'];
        $this->reposts = $values['reposts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
