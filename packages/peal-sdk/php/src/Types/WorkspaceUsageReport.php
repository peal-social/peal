<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a workspace used against its plan, now and day by day (UTC). Counts only: nothing here is priced or limits anything.
 */
class WorkspaceUsageReport extends JsonSerializableType
{
    /**
     * @var ?PlanAllowances $allowances The plan's limits. Null on a server that does not bill.
     */
    #[JsonProperty('allowances')]
    public ?PlanAllowances $allowances;

    /**
     * @var Usage $current What each limit counts now, as the billing page shows it.
     */
    #[JsonProperty('current')]
    public Usage $current;

    /**
     * @var array<UsageDay> $days Every day of the period, oldest first.
     */
    #[JsonProperty('days'), ArrayType([UsageDay::class])]
    public array $days;

    /**
     * @var UsagePeriod $period The days the report covers.
     */
    #[JsonProperty('period')]
    public UsagePeriod $period;

    /**
     * @var ?value-of<Plan> $plan The workspace's plan. Null on a server that does not bill.
     */
    #[JsonProperty('plan')]
    public ?string $plan;

    /**
     * @var ?UsageSharing $sharedWith For a workspace a partner owns, whose channels count against the plan of the partner's home workspace. Null otherwise.
     */
    #[JsonProperty('sharedWith')]
    public ?UsageSharing $sharedWith;

    /**
     * @var UsageTotals $totals The period's usage, added up.
     */
    #[JsonProperty('totals')]
    public UsageTotals $totals;

    /**
     * @param array{
     *   current: Usage,
     *   days: array<UsageDay>,
     *   period: UsagePeriod,
     *   totals: UsageTotals,
     *   allowances?: ?PlanAllowances,
     *   plan?: ?value-of<Plan>,
     *   sharedWith?: ?UsageSharing,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowances = $values['allowances'] ?? null;
        $this->current = $values['current'];
        $this->days = $values['days'];
        $this->period = $values['period'];
        $this->plan = $values['plan'] ?? null;
        $this->sharedWith = $values['sharedWith'] ?? null;
        $this->totals = $values['totals'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
