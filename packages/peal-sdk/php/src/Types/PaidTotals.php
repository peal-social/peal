<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What some ads did over some days, as their network counted them.
 */
class PaidTotals extends JsonSerializableType
{
    /**
     * @var int $clicks Clicks on the ads, as the network counts them.
     */
    #[JsonProperty('clicks')]
    public int $clicks;

    /**
     * @var int $impressions How many times the ads were shown.
     */
    #[JsonProperty('impressions')]
    public int $impressions;

    /**
     * @var int $reach The sum of each day's reach, the people who saw the ads that day: someone seen on several days counts on each. 0 where the account's `capabilities.reach` is false.
     */
    #[JsonProperty('reach')]
    public int $reach;

    /**
     * @var ?int $results Reactions, comments and shares the network counts on the promoted post. Null when it reported none, which is not zero, and where the account's `capabilities.results` is false.
     */
    #[JsonProperty('results')]
    public ?int $results;

    /**
     * @var int $spend What the ads spent, in the ad account's currency's minor units.
     */
    #[JsonProperty('spend')]
    public int $spend;

    /**
     * @param array{
     *   clicks: int,
     *   impressions: int,
     *   reach: int,
     *   spend: int,
     *   results?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->clicks = $values['clicks'];
        $this->impressions = $values['impressions'];
        $this->reach = $values['reach'];
        $this->results = $values['results'] ?? null;
        $this->spend = $values['spend'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
