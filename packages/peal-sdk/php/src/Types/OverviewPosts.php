<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A workspace's posts that need someone, counted.
 */
class OverviewPosts extends JsonSerializableType
{
    /**
     * @var int $awaitingApproval How many posts wait for an approval.
     */
    #[JsonProperty('awaitingApproval')]
    public int $awaitingApproval;

    /**
     * @var int $failedLast7Days How many posts finished in the last 7 days with a channel that failed (the outcomes `failed` and `partiallyPublished`).
     */
    #[JsonProperty('failedLast7Days')]
    public int $failedLast7Days;

    /**
     * @var bool $mayApprove Whether the caller may approve the posts that wait.
     */
    #[JsonProperty('mayApprove')]
    public bool $mayApprove;

    /**
     * @var int $scheduledNext7Days How many posts go out in the next 7 days.
     */
    #[JsonProperty('scheduledNext7Days')]
    public int $scheduledNext7Days;

    /**
     * @var int $unconfirmedLast7Days How many posts finished in the last 7 days with a channel that may have them live and must be checked (the outcome `unconfirmed`).
     */
    #[JsonProperty('unconfirmedLast7Days')]
    public int $unconfirmedLast7Days;

    /**
     * @param array{
     *   awaitingApproval: int,
     *   failedLast7Days: int,
     *   mayApprove: bool,
     *   scheduledNext7Days: int,
     *   unconfirmedLast7Days: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->awaitingApproval = $values['awaitingApproval'];
        $this->failedLast7Days = $values['failedLast7Days'];
        $this->mayApprove = $values['mayApprove'];
        $this->scheduledNext7Days = $values['scheduledNext7Days'];
        $this->unconfirmedLast7Days = $values['unconfirmedLast7Days'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
