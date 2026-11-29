<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * What a boost as asked would commit at most, and the room the ad account has for it, in the account's currency's minor units. Nothing is reserved.
 */
class BoostQuote extends JsonSerializableType
{
    /**
     * @var ?int $capRoom What the account's own spending cap leaves after its boosts, in minor units; null when it has no cap.
     */
    #[JsonProperty('capRoom')]
    public ?int $capRoom;

    /**
     * @var int $ceiling The account's monthly ceiling, in minor units.
     */
    #[JsonProperty('ceiling')]
    public int $ceiling;

    /**
     * @var int $commitment The most the boost can cost, in minor units: what is counted against the ceiling.
     */
    #[JsonProperty('commitment')]
    public int $commitment;

    /**
     * @var int $committed What the account's other boosts commit in the fullest calendar month the run touches, in minor units.
     */
    #[JsonProperty('committed')]
    public int $committed;

    /**
     * @var string $currency The currency of every amount here, the ad account's: an ISO 4217 code in capitals.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @var int $days How many calendar days of the account's time zone the run touches.
     */
    #[JsonProperty('days')]
    public int $days;

    /**
     * @var DateTime $endsAt When the run would end, in UTC (ISO 8601).
     */
    #[JsonProperty('endsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $endsAt;

    /**
     * @var float $minorUnitDigits How many decimal digits the account's currency has below its unit, as its network counts them: 2 for most currencies, 0 for those without a minor unit. Divide an amount by 10 to this power to show it.
     */
    #[JsonProperty('minorUnitDigits')]
    public float $minorUnitDigits;

    /**
     * @var DateTime $startsAt When the run would start, in UTC (ISO 8601): now when the request left it out.
     */
    #[JsonProperty('startsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $startsAt;

    /**
     * @param array{
     *   ceiling: int,
     *   commitment: int,
     *   committed: int,
     *   currency: string,
     *   days: int,
     *   endsAt: DateTime,
     *   minorUnitDigits: float,
     *   startsAt: DateTime,
     *   capRoom?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->capRoom = $values['capRoom'] ?? null;
        $this->ceiling = $values['ceiling'];
        $this->commitment = $values['commitment'];
        $this->committed = $values['committed'];
        $this->currency = $values['currency'];
        $this->days = $values['days'];
        $this->endsAt = $values['endsAt'];
        $this->minorUnitDigits = $values['minorUnitDigits'];
        $this->startsAt = $values['startsAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
