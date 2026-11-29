<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * An endpoint's failed deliveries to send again, made in a time range, of a type.
 */
class WebhookRedeliveryOfFailed extends JsonSerializableType
{
    /**
     * @var string $endpointId The id of the endpoint whose failed deliveries to send.
     */
    #[JsonProperty('endpointId')]
    public string $endpointId;

    /**
     * @var ?value-of<SubscribableWebhookEventType> $eventType Only the deliveries of this event type. Any when left out.
     */
    #[JsonProperty('eventType')]
    public ?string $eventType;

    /**
     * @var ?DateTime $since Only the deliveries made at or after this instant, in UTC (ISO 8601).
     */
    #[JsonProperty('since'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $since;

    /**
     * @var ?DateTime $until Only the deliveries made before this instant, in UTC (ISO 8601).
     */
    #[JsonProperty('until'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $until;

    /**
     * @param array{
     *   endpointId: string,
     *   eventType?: ?value-of<SubscribableWebhookEventType>,
     *   since?: ?DateTime,
     *   until?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->endpointId = $values['endpointId'];
        $this->eventType = $values['eventType'] ?? null;
        $this->since = $values['since'] ?? null;
        $this->until = $values['until'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
