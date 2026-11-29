<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A campaign of an ad account as last read from its network, made through Peal or not, with what it did over the report's days.
 */
class AdCampaign extends JsonSerializableType
{
    /**
     * @var ?int $dailyBudget The campaign's budget for each day, in the account's currency's minor units; null when the campaign has no daily budget of its own.
     */
    #[JsonProperty('dailyBudget')]
    public ?int $dailyBudget;

    /**
     * @var ?DateTime $endsAt When the campaign ends, in UTC (ISO 8601); null when it has no end.
     */
    #[JsonProperty('endsAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $endsAt;

    /**
     * @var string $externalId The campaign's id at its network, which `listAds` takes as `campaignId`.
     */
    #[JsonProperty('externalId')]
    public string $externalId;

    /**
     * @var ?string $kind The network's own word for the campaign's kind, where it gives one (Google Ads' channel: `SEARCH`, `PERFORMANCE_MAX`); null on Meta, whose `objective` says it. Older servers leave it out.
     */
    #[JsonProperty('kind')]
    public ?string $kind;

    /**
     * @var string $name The campaign's name at its network.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var value-of<CampaignObjective> $objective What the campaign is for.
     */
    #[JsonProperty('objective')]
    public string $objective;

    /**
     * @var string $rawStatus The campaign's status, as its network writes it.
     */
    #[JsonProperty('rawStatus')]
    public string $rawStatus;

    /**
     * @var ?DateTime $startsAt When the campaign starts, in UTC (ISO 8601); null when the network gave no start.
     */
    #[JsonProperty('startsAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $startsAt;

    /**
     * @var value-of<AdObjectStatus> $status Whether the campaign runs, in Peal's words.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var DateTime $syncedAt When Peal last read the campaign, in UTC (ISO 8601).
     */
    #[JsonProperty('syncedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $syncedAt;

    /**
     * @var ?int $totalBudget The campaign's budget for its whole run, in the account's currency's minor units; null when the campaign has no total budget of its own.
     */
    #[JsonProperty('totalBudget')]
    public ?int $totalBudget;

    /**
     * @var PaidTotals $totals What the campaign did over the report's days.
     */
    #[JsonProperty('totals')]
    public PaidTotals $totals;

    /**
     * @param array{
     *   externalId: string,
     *   name: string,
     *   objective: value-of<CampaignObjective>,
     *   rawStatus: string,
     *   status: value-of<AdObjectStatus>,
     *   syncedAt: DateTime,
     *   totals: PaidTotals,
     *   dailyBudget?: ?int,
     *   endsAt?: ?DateTime,
     *   kind?: ?string,
     *   startsAt?: ?DateTime,
     *   totalBudget?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->dailyBudget = $values['dailyBudget'] ?? null;
        $this->endsAt = $values['endsAt'] ?? null;
        $this->externalId = $values['externalId'];
        $this->kind = $values['kind'] ?? null;
        $this->name = $values['name'];
        $this->objective = $values['objective'];
        $this->rawStatus = $values['rawStatus'];
        $this->startsAt = $values['startsAt'] ?? null;
        $this->status = $values['status'];
        $this->syncedAt = $values['syncedAt'];
        $this->totalBudget = $values['totalBudget'] ?? null;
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
