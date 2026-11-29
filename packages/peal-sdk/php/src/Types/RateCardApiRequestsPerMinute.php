<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * API requests a minute, per key and per application. With a payment method, the server's setting decides.
 */
class RateCardApiRequestsPerMinute extends JsonSerializableType
{
    /**
     * @var int $onRequest The rate limit staff may set for a workspace on request.
     */
    #[JsonProperty('onRequest')]
    public int $onRequest;

    /**
     * @var int $withoutPaymentMethod The rate limit of a billing account without a payment method.
     */
    #[JsonProperty('withoutPaymentMethod')]
    public int $withoutPaymentMethod;

    /**
     * @param array{
     *   onRequest: int,
     *   withoutPaymentMethod: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->onRequest = $values['onRequest'];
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
