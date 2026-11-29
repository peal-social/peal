<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A unit price: `cents` for every `per` units.
 */
class UnitPrice extends JsonSerializableType
{
    /**
     * @var int $cents The price, in cents excluding tax.
     */
    #[JsonProperty('cents')]
    public int $cents;

    /**
     * @var int $per How many units the price is for.
     */
    #[JsonProperty('per')]
    public int $per;

    /**
     * @param array{
     *   cents: int,
     *   per: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->cents = $values['cents'];
        $this->per = $values['per'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
