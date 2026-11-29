<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A dashboard's numbers for the channels of one platform.
 */
class PlatformDashboard extends JsonSerializableType
{
    /**
     * @var FollowerChange $followers Followers at the end of the range, and their change over it.
     */
    #[JsonProperty('followers')]
    public FollowerChange $followers;

    /**
     * @var FollowerChange $previousFollowers Followers at the end of the range before, and their change over it.
     */
    #[JsonProperty('previousFollowers')]
    public FollowerChange $previousFollowers;

    /**
     * @var bool $previousKept Whether the range before is still all kept. False when a platform's terms keep its numbers for less than the range before goes back (Pinterest 90 days, LinkedIn pages a year): previousTotals and previousFollowers then miss what was deleted, and no change against them should be shown.
     */
    #[JsonProperty('previousKept')]
    public bool $previousKept;

    /**
     * @var DashboardTotals $previousTotals The totals of the posts published over the range before, of the same length.
     */
    #[JsonProperty('previousTotals')]
    public DashboardTotals $previousTotals;

    /**
     * @var DashboardTotals $totals The totals of the posts published over the range.
     */
    #[JsonProperty('totals')]
    public DashboardTotals $totals;

    /**
     * @var value-of<Platform> $platform The platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @param array{
     *   followers: FollowerChange,
     *   previousFollowers: FollowerChange,
     *   previousKept: bool,
     *   previousTotals: DashboardTotals,
     *   totals: DashboardTotals,
     *   platform: value-of<Platform>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->followers = $values['followers'];
        $this->previousFollowers = $values['previousFollowers'];
        $this->previousKept = $values['previousKept'];
        $this->previousTotals = $values['previousTotals'];
        $this->totals = $values['totals'];
        $this->platform = $values['platform'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
