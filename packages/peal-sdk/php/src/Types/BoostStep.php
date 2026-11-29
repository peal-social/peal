<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * A request Peal sent the ad network for a boost, from the boost's journal.
 */
class BoostStep extends JsonSerializableType
{
    /**
     * @var ?DateTime $finishedAt When the request ended, in UTC (ISO 8601); null while it is in flight.
     */
    #[JsonProperty('finishedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $finishedAt;

    /**
     * @var ?string $networkCode The network's own code for its refusal; null otherwise.
     */
    #[JsonProperty('networkCode')]
    public ?string $networkCode;

    /**
     * @var ?value-of<BoostStepOutcome> $outcome How the request ended; null while it is in flight.
     */
    #[JsonProperty('outcome')]
    public ?string $outcome;

    /**
     * @var DateTime $startedAt When Peal sent the request, in UTC (ISO 8601).
     */
    #[JsonProperty('startedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $startedAt;

    /**
     * @var value-of<BoostStepStep> $step What the request did: make the campaign, its ad set or its ad, each paused (`createCampaign`, `createAdSet`, `createAd`); turn the ad, the ad set or the campaign on (`activateAd`, `activateAdSet`, `activateCampaign`, the one request that spends); or `pause` or `resume` the boost.
     */
    #[JsonProperty('step')]
    public string $step;

    /**
     * @param array{
     *   startedAt: DateTime,
     *   step: value-of<BoostStepStep>,
     *   finishedAt?: ?DateTime,
     *   networkCode?: ?string,
     *   outcome?: ?value-of<BoostStepOutcome>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->finishedAt = $values['finishedAt'] ?? null;
        $this->networkCode = $values['networkCode'] ?? null;
        $this->outcome = $values['outcome'] ?? null;
        $this->startedAt = $values['startedAt'];
        $this->step = $values['step'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
