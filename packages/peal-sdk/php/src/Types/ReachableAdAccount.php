<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * An ad account a sign-in reaches at its network, before the workspace connects it.
 */
class ReachableAdAccount extends JsonSerializableType
{
    /**
     * @var bool $connected Whether the workspace already connects the account.
     */
    #[JsonProperty('connected')]
    public bool $connected;

    /**
     * @var string $currency The account's currency, an ISO 4217 code in capitals.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @var string $externalId The account's id at its network, which `connectAccounts` takes in `externalIds`.
     */
    #[JsonProperty('externalId')]
    public string $externalId;

    /**
     * @var string $name The account's name at its network.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var ?int $spendCap The account's own spending cap at its network, in its currency's minor units; null when it has none.
     */
    #[JsonProperty('spendCap')]
    public ?int $spendCap;

    /**
     * @var value-of<AdAccountStatus> $status Where the account stands at its network.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var ?string $timeZone The account's time zone, an IANA name such as Europe/Paris; null when the network gave one Peal does not know.
     */
    #[JsonProperty('timeZone')]
    public ?string $timeZone;

    /**
     * @var ?value-of<AdAccountUnsupported> $unsupported Why Peal cannot connect the account; null when it can.
     */
    #[JsonProperty('unsupported')]
    public ?string $unsupported;

    /**
     * @param array{
     *   connected: bool,
     *   currency: string,
     *   externalId: string,
     *   name: string,
     *   status: value-of<AdAccountStatus>,
     *   spendCap?: ?int,
     *   timeZone?: ?string,
     *   unsupported?: ?value-of<AdAccountUnsupported>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->connected = $values['connected'];
        $this->currency = $values['currency'];
        $this->externalId = $values['externalId'];
        $this->name = $values['name'];
        $this->spendCap = $values['spendCap'] ?? null;
        $this->status = $values['status'];
        $this->timeZone = $values['timeZone'] ?? null;
        $this->unsupported = $values['unsupported'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
