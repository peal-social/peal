<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A delivery a call did not send again, and why.
 */
class WebhookRedeliverySkipped extends JsonSerializableType
{
    /**
     * @var string $deliveryId The id of the delivery that was not sent again.
     */
    #[JsonProperty('deliveryId')]
    public string $deliveryId;

    /**
     * @var value-of<WebhookRedeliverySkip> $reason Why it was not sent again.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   deliveryId: string,
     *   reason: value-of<WebhookRedeliverySkip>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->deliveryId = $values['deliveryId'];
        $this->reason = $values['reason'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
