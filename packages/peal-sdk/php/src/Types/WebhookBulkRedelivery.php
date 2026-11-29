<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a call to send many deliveries again did.
 */
class WebhookBulkRedelivery extends JsonSerializableType
{
    /**
     * @var array<WebhookDelivery> $redelivered The new deliveries, still pending: one per delivery sent again.
     */
    #[JsonProperty('redelivered'), ArrayType([WebhookDelivery::class])]
    public array $redelivered;

    /**
     * @var int $remaining How many more failed deliveries the selection holds: call again for them. 0 for a call by ids.
     */
    #[JsonProperty('remaining')]
    public int $remaining;

    /**
     * @var array<WebhookRedeliverySkipped> $skipped The deliveries asked for that were not sent again.
     */
    #[JsonProperty('skipped'), ArrayType([WebhookRedeliverySkipped::class])]
    public array $skipped;

    /**
     * @param array{
     *   redelivered: array<WebhookDelivery>,
     *   remaining: int,
     *   skipped: array<WebhookRedeliverySkipped>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->redelivered = $values['redelivered'];
        $this->remaining = $values['remaining'];
        $this->skipped = $values['skipped'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
