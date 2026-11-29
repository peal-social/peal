<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Media stored across the billing account, in decimal bytes (fair use).
 */
class RateCardStorage extends JsonSerializableType
{
    /**
     * @var int $minimum The least a billing account with a payment method may store.
     */
    #[JsonProperty('minimum')]
    public int $minimum;

    /**
     * @var int $perAccount What each connected account adds, with a payment method.
     */
    #[JsonProperty('perAccount')]
    public int $perAccount;

    /**
     * @var int $withoutPaymentMethod What a billing account without a payment method may store.
     */
    #[JsonProperty('withoutPaymentMethod')]
    public int $withoutPaymentMethod;

    /**
     * @param array{
     *   minimum: int,
     *   perAccount: int,
     *   withoutPaymentMethod: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->minimum = $values['minimum'];
        $this->perAccount = $values['perAccount'];
        $this->withoutPaymentMethod = $values['withoutPaymentMethod'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
