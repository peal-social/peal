<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The prices, by currency: US dollars only.
 */
class RateCardPrices extends JsonSerializableType
{
    /**
     * @var Prices $usd The prices in US dollars.
     */
    #[JsonProperty('usd')]
    public Prices $usd;

    /**
     * @param array{
     *   usd: Prices,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->usd = $values['usd'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
