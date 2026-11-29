<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a partner account used across the workspaces it holds, day by day (UTC), and per workspace. Counts only: nothing here is priced or limits anything.
 */
class PartnerUsageReport extends JsonSerializableType
{
    /**
     * @var ?PlanAllowances $allowances The limits of the home workspace's plan. Null on a server that does not bill.
     */
    #[JsonProperty('allowances')]
    public ?PlanAllowances $allowances;

    /**
     * @var ?PartnerHoldings $current What the account holds now. Null on a page after the first, which answers its own workspaces alone.
     */
    #[JsonProperty('current')]
    public ?PartnerHoldings $current;

    /**
     * @var ?array<PartnerUsageReportDay> $days Every day of the period, oldest first. Null on a page after the first.
     */
    #[JsonProperty('days'), ArrayType([PartnerUsageReportDay::class])]
    public ?array $days;

    /**
     * @var UsagePeriod $period The days the report covers.
     */
    #[JsonProperty('period')]
    public UsagePeriod $period;

    /**
     * @var ?value-of<Plan> $plan The home workspace's plan. Null on a server that does not bill.
     */
    #[JsonProperty('plan')]
    public ?string $plan;

    /**
     * @var ?UsageTotals $totals The period's usage across every workspace that still exists, with `channelDays` from the partner's daily counts. Null on a page after the first.
     */
    #[JsonProperty('totals')]
    public ?UsageTotals $totals;

    /**
     * @var TenantUsagePage $workspaces A page of the partner's workspaces, with what each used.
     */
    #[JsonProperty('workspaces')]
    public TenantUsagePage $workspaces;

    /**
     * @param array{
     *   period: UsagePeriod,
     *   workspaces: TenantUsagePage,
     *   allowances?: ?PlanAllowances,
     *   current?: ?PartnerHoldings,
     *   days?: ?array<PartnerUsageReportDay>,
     *   plan?: ?value-of<Plan>,
     *   totals?: ?UsageTotals,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowances = $values['allowances'] ?? null;
        $this->current = $values['current'] ?? null;
        $this->days = $values['days'] ?? null;
        $this->period = $values['period'];
        $this->plan = $values['plan'] ?? null;
        $this->totals = $values['totals'] ?? null;
        $this->workspaces = $values['workspaces'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
