<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A day (UTC) of a partner's usage, across the workspaces it holds.
 */
class PartnerUsageReportDay extends JsonSerializableType
{
    /**
     * @var array<PlatformPosts> $byPlatform The day's posts by platform, in the workspaces that still exist.
     */
    #[JsonProperty('byPlatform'), ArrayType([PlatformPosts::class])]
    public array $byPlatform;

    /**
     * @var ?int $channels The channels connected across the partner's home workspace and every workspace it owned at the end of the day. Null for a day the server kept no count of.
     */
    #[JsonProperty('channels')]
    public ?int $channels;

    /**
     * @var DateTime $day The day, in UTC.
     */
    #[JsonProperty('day'), Date(Date::TYPE_DATE)]
    public DateTime $day;

    /**
     * @var int $publishedPosts The posts that went out that day, one per channel, in the workspaces that still exist.
     */
    #[JsonProperty('publishedPosts')]
    public int $publishedPosts;

    /**
     * @var ?int $workspaces The workspaces the partner owned at the end of the day, those offboarded since included. Null for a day without a count.
     */
    #[JsonProperty('workspaces')]
    public ?int $workspaces;

    /**
     * @param array{
     *   byPlatform: array<PlatformPosts>,
     *   day: DateTime,
     *   publishedPosts: int,
     *   channels?: ?int,
     *   workspaces?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->byPlatform = $values['byPlatform'];
        $this->channels = $values['channels'] ?? null;
        $this->day = $values['day'];
        $this->publishedPosts = $values['publishedPosts'];
        $this->workspaces = $values['workspaces'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
