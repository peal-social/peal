<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * An ad account connected to the workspace, with what Peal last read of it and whether it may spend through Peal. Its amounts are in its currency's minor units.
 */
class AdAccount extends JsonSerializableType
{
    /**
     * @var value-of<AdAccess> $access Whether Peal's reads of the account work through its sign-in.
     */
    #[JsonProperty('access')]
    public string $access;

    /**
     * @var ?int $amountSpent What the account spent against its own spending cap, in its currency's minor units, as last read; null where the network gives none (Google Ads).
     */
    #[JsonProperty('amountSpent')]
    public ?int $amountSpent;

    /**
     * @var ?AdAccountCapabilities $capabilities What Peal reads and does on the account, as its network allows. Older servers leave it out: they knew only Meta, which allows all of it.
     */
    #[JsonProperty('capabilities')]
    public ?AdAccountCapabilities $capabilities;

    /**
     * @var DateTime $connectedAt When the account was connected to the workspace, in UTC (ISO 8601).
     */
    #[JsonProperty('connectedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $connectedAt;

    /**
     * @var string $connectionId The id of the sign-in the account is read through, as `listConnections` answers it.
     */
    #[JsonProperty('connectionId')]
    public string $connectionId;

    /**
     * @var string $currency The account's currency, an ISO 4217 code in capitals. Every amount of the account is in it.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @var string $externalId The account's id at its network.
     */
    #[JsonProperty('externalId')]
    public string $externalId;

    /**
     * @var string $id The ad account's id in Peal.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var float $minorUnitDigits How many decimal digits the account's currency has below its unit, as its network counts them: 2 for most currencies, 0 for those without a minor unit. Divide an amount by 10 to this power to show it.
     */
    #[JsonProperty('minorUnitDigits')]
    public float $minorUnitDigits;

    /**
     * @var ?int $monthlyCeiling The most the account's boosts made through Peal may commit in one calendar month of its time zone, in its currency's minor units; null while spending is off.
     */
    #[JsonProperty('monthlyCeiling')]
    public ?int $monthlyCeiling;

    /**
     * @var string $name The account's name at its network.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var value-of<AdNetwork> $network The account's ad network.
     */
    #[JsonProperty('network')]
    public string $network;

    /**
     * @var ?DateTime $newAdsUntrackedUntil On a server that bills, once the billing account used the managed ads its month allows: until when the account's new ads are not tracked, the first of next month in UTC (ISO 8601). Their numbers are not read; ads already counted, and those of boosts made through Peal, keep updating. Null while new ads are tracked. Older servers leave it out.
     */
    #[JsonProperty('newAdsUntrackedUntil'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $newAdsUntrackedUntil;

    /**
     * @var ?string $reachedThrough On Google Ads, the id of the manager account the account is read through, in digits; null when it is reached directly, and on Meta. Older servers leave it out.
     */
    #[JsonProperty('reachedThrough')]
    public ?string $reachedThrough;

    /**
     * @var ?int $spendCap The account's own spending cap at its network, in its currency's minor units; null when it has none.
     */
    #[JsonProperty('spendCap')]
    public ?int $spendCap;

    /**
     * @var bool $spendingEnabled Whether an owner allowed the account to spend through Peal (`setSpending`).
     */
    #[JsonProperty('spendingEnabled')]
    public bool $spendingEnabled;

    /**
     * @var value-of<AdAccountStatus> $status Where the account stands at its network.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var ?DateTime $syncedAt When the account's campaigns and numbers were last read whole, in UTC (ISO 8601): every hour on Meta, every six hours on Google Ads. Null until the first whole read.
     */
    #[JsonProperty('syncedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $syncedAt;

    /**
     * @var string $timeZone The account's time zone, an IANA name such as Europe/Paris. Its calendar days, weeks and months run in it.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @var ?DateTime $unreachableSince Since when no way reaches the account at its network, in UTC (ISO 8601): the manager it was read through no longer holds it, and the sign-in reaches it no other way. Its reads are put off, and what was read of it is kept. Null while it is read. Older servers leave it out.
     */
    #[JsonProperty('unreachableSince'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $unreachableSince;

    /**
     * @param array{
     *   access: value-of<AdAccess>,
     *   connectedAt: DateTime,
     *   connectionId: string,
     *   currency: string,
     *   externalId: string,
     *   id: string,
     *   minorUnitDigits: float,
     *   name: string,
     *   network: value-of<AdNetwork>,
     *   spendingEnabled: bool,
     *   status: value-of<AdAccountStatus>,
     *   timeZone: string,
     *   amountSpent?: ?int,
     *   capabilities?: ?AdAccountCapabilities,
     *   monthlyCeiling?: ?int,
     *   newAdsUntrackedUntil?: ?DateTime,
     *   reachedThrough?: ?string,
     *   spendCap?: ?int,
     *   syncedAt?: ?DateTime,
     *   unreachableSince?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->access = $values['access'];
        $this->amountSpent = $values['amountSpent'] ?? null;
        $this->capabilities = $values['capabilities'] ?? null;
        $this->connectedAt = $values['connectedAt'];
        $this->connectionId = $values['connectionId'];
        $this->currency = $values['currency'];
        $this->externalId = $values['externalId'];
        $this->id = $values['id'];
        $this->minorUnitDigits = $values['minorUnitDigits'];
        $this->monthlyCeiling = $values['monthlyCeiling'] ?? null;
        $this->name = $values['name'];
        $this->network = $values['network'];
        $this->newAdsUntrackedUntil = $values['newAdsUntrackedUntil'] ?? null;
        $this->reachedThrough = $values['reachedThrough'] ?? null;
        $this->spendCap = $values['spendCap'] ?? null;
        $this->spendingEnabled = $values['spendingEnabled'];
        $this->status = $values['status'];
        $this->syncedAt = $values['syncedAt'] ?? null;
        $this->timeZone = $values['timeZone'];
        $this->unreachableSince = $values['unreachableSince'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
