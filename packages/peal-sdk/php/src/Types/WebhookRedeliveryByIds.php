<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The deliveries to send again, by id.
 */
class WebhookRedeliveryByIds extends JsonSerializableType
{
    /**
     * @var array<string> $deliveryIds The ids of the deliveries to send again, from 1 to 100.
     */
    #[JsonProperty('deliveryIds'), ArrayType(['string'])]
    public array $deliveryIds;

    /**
     * @param array{
     *   deliveryIds: array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->deliveryIds = $values['deliveryIds'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
