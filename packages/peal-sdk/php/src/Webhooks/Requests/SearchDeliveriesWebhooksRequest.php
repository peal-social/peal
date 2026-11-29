<?php

namespace Peal\Webhooks\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\WebhookEventType;
use Peal\Types\WebhookDeliveryStatus;
use DateTime;

class SearchDeliveriesWebhooksRequest extends JsonSerializableType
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
     * @var ?string $endpointId Only the deliveries to this endpoint.
     */
    public ?string $endpointId;

    /**
     * @var ?DateTime $since Only the deliveries made at or after this instant, in UTC (ISO 8601).
     */
    public ?DateTime $since;

    /**
     * @var ?DateTime $until Only the deliveries made before this instant, in UTC (ISO 8601).
     */
    public ?DateTime $until;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     *   eventType?: ?value-of<WebhookEventType>,
     *   status?: ?value-of<WebhookDeliveryStatus>,
     *   endpointId?: ?string,
     *   since?: ?DateTime,
     *   until?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->eventType = $values['eventType'] ?? null;
        $this->status = $values['status'] ?? null;
        $this->endpointId = $values['endpointId'] ?? null;
        $this->since = $values['since'] ?? null;
        $this->until = $values['until'] ?? null;
    }
}
