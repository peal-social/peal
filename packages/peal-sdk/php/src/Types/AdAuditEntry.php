<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A line of the ads audit trail: a decision about spending or a change to a boost, with who made it and the amounts.
 */
class AdAuditEntry extends JsonSerializableType
{
    /**
     * @var ?string $accountId The id of the ad account the entry is about; null when it is about none.
     */
    #[JsonProperty('accountId')]
    public ?string $accountId;

    /**
     * @var value-of<AdAuditAction> $action What happened.
     */
    #[JsonProperty('action')]
    public string $action;

    /**
     * @var array<string, int> $amounts The amounts the entry records, by name (`ceiling`, `previousCeiling`, `budget`, `committed`), in the minor units of `currency`.
     */
    #[JsonProperty('amounts'), ArrayType(['string' => 'integer'])]
    public array $amounts;

    /**
     * @var DateTime $at When it happened, in UTC (ISO 8601).
     */
    #[JsonProperty('at'), Date(Date::TYPE_DATETIME)]
    public DateTime $at;

    /**
     * @var ?string $boostId The id of the boost the entry is about; null when it is about none.
     */
    #[JsonProperty('boostId')]
    public ?string $boostId;

    /**
     * @var ?AdAuditEntryBy $by Who did it: a member, or an API key. Null for what Peal's own jobs found (a start confirmed, an end, a failure), and once the member's account is closed.
     */
    #[JsonProperty('by')]
    public ?AdAuditEntryBy $by;

    /**
     * @var ?string $currency The currency of `amounts`, an ISO 4217 code in capitals; null when the entry gives none.
     */
    #[JsonProperty('currency')]
    public ?string $currency;

    /**
     * @var string $id The entry's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @param array{
     *   action: value-of<AdAuditAction>,
     *   amounts: array<string, int>,
     *   at: DateTime,
     *   id: string,
     *   accountId?: ?string,
     *   boostId?: ?string,
     *   by?: ?AdAuditEntryBy,
     *   currency?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accountId = $values['accountId'] ?? null;
        $this->action = $values['action'];
        $this->amounts = $values['amounts'];
        $this->at = $values['at'];
        $this->boostId = $values['boostId'] ?? null;
        $this->by = $values['by'] ?? null;
        $this->currency = $values['currency'] ?? null;
        $this->id = $values['id'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
