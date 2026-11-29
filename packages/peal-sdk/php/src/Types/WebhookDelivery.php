<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * One event on its way to an endpoint, as the endpoint's log keeps it.
 */
class WebhookDelivery extends JsonSerializableType
{
    /**
     * @var int $attempts How many attempts were made so far, out of 8.
     */
    #[JsonProperty('attempts')]
    public int $attempts;

    /**
     * @var ?DateTime $completedAt When the delivery succeeded or failed for good, in UTC (ISO 8601). Null while it is pending.
     */
    #[JsonProperty('completedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $completedAt;

    /**
     * @var DateTime $createdAt When the delivery was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?int $durationMs How long the last attempt took, in milliseconds. Null before the first attempt.
     */
    #[JsonProperty('durationMs')]
    public ?int $durationMs;

    /**
     * @var string $endpointId The id of the endpoint the delivery goes to.
     */
    #[JsonProperty('endpointId')]
    public string $endpointId;

    /**
     * @var ?value-of<WebhookAttemptError> $error Why the last attempt got no answer, when it got none. Null otherwise.
     */
    #[JsonProperty('error')]
    public ?string $error;

    /**
     * @var string $eventId The event's id, which the receiver gets as `webhook-id`.
     */
    #[JsonProperty('eventId')]
    public string $eventId;

    /**
     * @var value-of<WebhookEventType> $eventType The event's type.
     */
    #[JsonProperty('eventType')]
    public string $eventType;

    /**
     * @var ?value-of<WebhookDeliveryFailure> $failureReason Why the delivery failed for good, once it has. Null otherwise.
     */
    #[JsonProperty('failureReason')]
    public ?string $failureReason;

    /**
     * @var string $id The delivery's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?DateTime $lastAttemptAt When the last attempt was made, in UTC (ISO 8601). Null before the first.
     */
    #[JsonProperty('lastAttemptAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $lastAttemptAt;

    /**
     * @var ?DateTime $nextAttemptAt When the next attempt is made, in UTC (ISO 8601), while one is left. Null otherwise.
     */
    #[JsonProperty('nextAttemptAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $nextAttemptAt;

    /**
     * @var ?string $redeliveryOf The id of the delivery this one sends again. Null for an event's first delivery.
     */
    #[JsonProperty('redeliveryOf')]
    public ?string $redeliveryOf;

    /**
     * @var ?string $responseExcerpt The start of what the receiver answered the last attempt with, when that was not a success: one line, 256 characters at most. Null otherwise.
     */
    #[JsonProperty('responseExcerpt')]
    public ?string $responseExcerpt;

    /**
     * @var ?int $responseStatus The HTTP status the receiver answered the last attempt with. Null before the first attempt, and when the last one got no answer.
     */
    #[JsonProperty('responseStatus')]
    public ?int $responseStatus;

    /**
     * @var value-of<WebhookDeliveryStatus> $status Where the delivery is.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var ?string $workspaceExternalId For a partner endpoint, the partner's own id for the workspace the event happened in. Null when the partner gave none, and for any other workspace.
     */
    #[JsonProperty('workspaceExternalId')]
    public ?string $workspaceExternalId;

    /**
     * @var string $workspaceId The id of the workspace the event happened in: for a partner endpoint, one of the partner's workspaces.
     */
    #[JsonProperty('workspaceId')]
    public string $workspaceId;

    /**
     * @param array{
     *   attempts: int,
     *   createdAt: DateTime,
     *   endpointId: string,
     *   eventId: string,
     *   eventType: value-of<WebhookEventType>,
     *   id: string,
     *   status: value-of<WebhookDeliveryStatus>,
     *   workspaceId: string,
     *   completedAt?: ?DateTime,
     *   durationMs?: ?int,
     *   error?: ?value-of<WebhookAttemptError>,
     *   failureReason?: ?value-of<WebhookDeliveryFailure>,
     *   lastAttemptAt?: ?DateTime,
     *   nextAttemptAt?: ?DateTime,
     *   redeliveryOf?: ?string,
     *   responseExcerpt?: ?string,
     *   responseStatus?: ?int,
     *   workspaceExternalId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->attempts = $values['attempts'];
        $this->completedAt = $values['completedAt'] ?? null;
        $this->createdAt = $values['createdAt'];
        $this->durationMs = $values['durationMs'] ?? null;
        $this->endpointId = $values['endpointId'];
        $this->error = $values['error'] ?? null;
        $this->eventId = $values['eventId'];
        $this->eventType = $values['eventType'];
        $this->failureReason = $values['failureReason'] ?? null;
        $this->id = $values['id'];
        $this->lastAttemptAt = $values['lastAttemptAt'] ?? null;
        $this->nextAttemptAt = $values['nextAttemptAt'] ?? null;
        $this->redeliveryOf = $values['redeliveryOf'] ?? null;
        $this->responseExcerpt = $values['responseExcerpt'] ?? null;
        $this->responseStatus = $values['responseStatus'] ?? null;
        $this->status = $values['status'];
        $this->workspaceExternalId = $values['workspaceExternalId'] ?? null;
        $this->workspaceId = $values['workspaceId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
