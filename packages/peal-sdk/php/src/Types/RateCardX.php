<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * X's API, which X bills per call and Peal passes through at X's rates.
 */
class RateCardX extends JsonSerializableType
{
    /**
     * @var int $defaultCeiling What a billing account spends on X a month unless it changes it, in cents.
     */
    #[JsonProperty('defaultCeiling')]
    public int $defaultCeiling;

    /**
     * @var RateCardXRates $rates X's published pay-per-use rates, in thousandths of a dollar.
     */
    #[JsonProperty('rates')]
    public RateCardXRates $rates;

    /**
     * @var DateTime $ratesReadOn The UTC day the rates were read on X's developer pricing page, which carries no date of its own, as `2026-11-20`.
     */
    #[JsonProperty('ratesReadOn'), Date(Date::TYPE_DATE)]
    public DateTime $ratesReadOn;

    /**
     * @param array{
     *   defaultCeiling: int,
     *   rates: RateCardXRates,
     *   ratesReadOn: DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->defaultCeiling = $values['defaultCeiling'];
        $this->rates = $values['rates'];
        $this->ratesReadOn = $values['ratesReadOn'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
