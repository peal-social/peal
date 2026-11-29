<?php

namespace Peal\Webhooks\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\WebhookEventType;
use Peal\Types\WebhookDeliveryStatus;

class ListDeliveriesWebhooksRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor The `nextCursor` of the page before, for the next page. The first page when left out.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many deliveries to answer, from 1 to 100. 30 when left out.
     */
    public ?string $limit;

    /**
     * @var ?value-of<WebhookEventType> $eventType Only the deliveries of this event type.
     */
    public ?string $eventType;

    /**
     * @var ?value-of<WebhookDeliveryStatus> $status Only the deliveries in this status.
     */
    public ?string $status;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     *   eventType?: ?value-of<WebhookEventType>,
     *   status?: ?value-of<WebhookDeliveryStatus>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->eventType = $values['eventType'] ?? null;
        $this->status = $values['status'] ?? null;
    }
}
