<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * Where a workspace is told what happens in it. It never shows its signing secret, which is shown once, when it is created or rotated.
 */
class WebhookEndpoint extends JsonSerializableType
{
    /**
     * @var array<string> $channelIds The ids of the channels it hears about, as saved. Empty for every channel. An event about no channel (a file, a boost) reaches it whatever it lists.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var DateTime $createdAt When the endpoint was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $description What the endpoint is for. Empty when none was given.
     */
    #[JsonProperty('description')]
    public string $description;

    /**
     * @var ?DateTime $disabledAt When the endpoint was turned off, in UTC (ISO 8601). Null while it is on.
     */
    #[JsonProperty('disabledAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $disabledAt;

    /**
     * @var ?value-of<WebhookDisabledReason> $disabledReason Why the endpoint was turned off. Null while it is on.
     */
    #[JsonProperty('disabledReason')]
    public ?string $disabledReason;

    /**
     * @var bool $enabled Whether the endpoint is on. Off, it is sent nothing, and events that happen meanwhile are not kept for it.
     */
    #[JsonProperty('enabled')]
    public bool $enabled;

    /**
     * @var array<value-of<SubscribableWebhookEventType>> $eventTypes The events the endpoint subscribes to.
     */
    #[JsonProperty('eventTypes'), ArrayType(['string'])]
    public array $eventTypes;

    /**
     * @var ?DateTime $failingSince Since when every attempt has failed, in UTC (ISO 8601). Null once one succeeded.
     */
    #[JsonProperty('failingSince'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $failingSince;

    /**
     * @var array<string> $headerNames The names of the headers its deliveries carry beside Peal's own. Their values are never shown: send them again to change them.
     */
    #[JsonProperty('headerNames'), ArrayType(['string'])]
    public array $headerNames;

    /**
     * @var string $id The endpoint's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?DateTime $previousSecretExpiresAt Until when the secret before the last rotation still signs deliveries beside the current one, in UTC (ISO 8601). Null when only the current one does.
     */
    #[JsonProperty('previousSecretExpiresAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $previousSecretExpiresAt;

    /**
     * @var value-of<WebhookEndpointScope> $scope What the endpoint hears.
     */
    #[JsonProperty('scope')]
    public string $scope;

    /**
     * @var DateTime $updatedAt When the endpoint was last changed, in UTC (ISO 8601).
     */
    #[JsonProperty('updatedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $updatedAt;

    /**
     * @var string $url The HTTPS address Peal sends the events to.
     */
    #[JsonProperty('url')]
    public string $url;

    /**
     * @var array<string> $workspaceIds The ids of the workspaces a `partner` endpoint hears, as saved. Empty for every one it hears, and always empty on an endpoint of the `workspace` scope.
     */
    #[JsonProperty('workspaceIds'), ArrayType(['string'])]
    public array $workspaceIds;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   createdAt: DateTime,
     *   description: string,
     *   enabled: bool,
     *   eventTypes: array<value-of<SubscribableWebhookEventType>>,
     *   headerNames: array<string>,
     *   id: string,
     *   scope: value-of<WebhookEndpointScope>,
     *   updatedAt: DateTime,
     *   url: string,
     *   workspaceIds: array<string>,
     *   disabledAt?: ?DateTime,
     *   disabledReason?: ?value-of<WebhookDisabledReason>,
     *   failingSince?: ?DateTime,
     *   previousSecretExpiresAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'];
        $this->createdAt = $values['createdAt'];
        $this->description = $values['description'];
        $this->disabledAt = $values['disabledAt'] ?? null;
        $this->disabledReason = $values['disabledReason'] ?? null;
        $this->enabled = $values['enabled'];
        $this->eventTypes = $values['eventTypes'];
        $this->failingSince = $values['failingSince'] ?? null;
        $this->headerNames = $values['headerNames'];
        $this->id = $values['id'];
        $this->previousSecretExpiresAt = $values['previousSecretExpiresAt'] ?? null;
        $this->scope = $values['scope'];
        $this->updatedAt = $values['updatedAt'];
        $this->url = $values['url'];
        $this->workspaceIds = $values['workspaceIds'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
