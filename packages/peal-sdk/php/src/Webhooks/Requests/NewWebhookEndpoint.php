<?php

namespace Peal\Webhooks\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use Peal\Types\SubscribableWebhookEventType;
use Peal\Types\WebhookHeader;
use Peal\Types\WebhookEndpointScope;

class NewWebhookEndpoint extends JsonSerializableType
{
    /**
     * @var ?array<string> $channelIds The ids of the channels the endpoint hears about, 50 at most. Every channel when left out or empty. An event about no channel (a file, a boost) reaches it whatever it lists.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public ?array $channelIds;

    /**
     * @var ?string $description What the endpoint is for, 200 characters at most. Empty when left out.
     */
    #[JsonProperty('description')]
    public ?string $description;

    /**
     * @var ?bool $enabled Whether the endpoint is on. On when left out.
     */
    #[JsonProperty('enabled')]
    public ?bool $enabled;

    /**
     * @var array<value-of<SubscribableWebhookEventType>> $eventTypes The events the endpoint subscribes to: one at least.
     */
    #[JsonProperty('eventTypes'), ArrayType(['string'])]
    public array $eventTypes;

    /**
     * @var ?array<WebhookHeader> $headers Headers every delivery carries beside Peal's own, 5 at most, each name once whatever its case. None when left out.
     */
    #[JsonProperty('headers'), ArrayType([WebhookHeader::class])]
    public ?array $headers;

    /**
     * @var ?value-of<WebhookEndpointScope> $scope What the endpoint hears. `workspace` when left out; `partner` only in a partner account's home workspace.
     */
    #[JsonProperty('scope')]
    public ?string $scope;

    /**
     * @var string $url The HTTPS address Peal sends the events to, 2048 characters at most: on the default port, on a public host, without credentials. Peal follows no redirect from it.
     */
    #[JsonProperty('url')]
    public string $url;

    /**
     * @var ?array<string> $workspaceIds The ids of the workspaces a `partner` endpoint hears, 200 at most, its home workspace only if listed. Every one when left out or empty. Refused on any other scope.
     */
    #[JsonProperty('workspaceIds'), ArrayType(['string'])]
    public ?array $workspaceIds;

    /**
     * @param array{
     *   eventTypes: array<value-of<SubscribableWebhookEventType>>,
     *   url: string,
     *   channelIds?: ?array<string>,
     *   description?: ?string,
     *   enabled?: ?bool,
     *   headers?: ?array<WebhookHeader>,
     *   scope?: ?value-of<WebhookEndpointScope>,
     *   workspaceIds?: ?array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'] ?? null;
        $this->description = $values['description'] ?? null;
        $this->enabled = $values['enabled'] ?? null;
        $this->eventTypes = $values['eventTypes'];
        $this->headers = $values['headers'] ?? null;
        $this->scope = $values['scope'] ?? null;
        $this->url = $values['url'];
        $this->workspaceIds = $values['workspaceIds'] ?? null;
    }
}
