<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The trial a workspace could start once, without a payment method. No new trial is offered: the free accounts replace it.
 */
class TrialOffer extends JsonSerializableType
{
    /**
     * @var bool $available Whether the member asking may start it for this workspace now. Always false: no new trial is offered.
     */
    #[JsonProperty('available')]
    public bool $available;

    /**
     * @var int $days How many days the trial lasts.
     */
    #[JsonProperty('days')]
    public int $days;

    /**
     * @var value-of<PaidPlan> $plan The plan the trial is of.
     */
    #[JsonProperty('plan')]
    public string $plan;

    /**
     * @param array{
     *   available: bool,
     *   days: int,
     *   plan: value-of<PaidPlan>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->available = $values['available'];
        $this->days = $values['days'];
        $this->plan = $values['plan'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
