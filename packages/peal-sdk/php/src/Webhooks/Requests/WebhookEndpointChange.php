<?php

namespace Peal\Webhooks\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use Peal\Types\SubscribableWebhookEventType;
use Peal\Types\WebhookHeaderChange;

class WebhookEndpointChange extends JsonSerializableType
{
    /**
     * @var ?array<string> $channelIds The ids of the channels the endpoint hears about, 50 at most. Empty for every channel again.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public ?array $channelIds;

    /**
     * @var ?string $description What the endpoint is for, 200 characters at most.
     */
    #[JsonProperty('description')]
    public ?string $description;

    /**
     * @var ?bool $enabled Whether the endpoint is on. Turned off, it is sent nothing and its pending deliveries fail; turned back on, it forgets the failures that turned it off.
     */
    #[JsonProperty('enabled')]
    public ?bool $enabled;

    /**
     * @var ?array<value-of<SubscribableWebhookEventType>> $eventTypes The events the endpoint subscribes to: one at least.
     */
    #[JsonProperty('eventTypes'), ArrayType(['string'])]
    public ?array $eventTypes;

    /**
     * @var ?array<WebhookHeaderChange> $headers The whole list of headers, 5 at most, in place of those the endpoint had: `[]` removes them, and leaving it out keeps them.
     */
    #[JsonProperty('headers'), ArrayType([WebhookHeaderChange::class])]
    public ?array $headers;

    /**
     * @var ?string $url The HTTPS address Peal sends the events to, 2048 characters at most: on the default port, on a public host, without credentials. Peal follows no redirect from it. On another origin, on an endpoint with headers, `headers` must come with it, each with its `value`, or `[]`.
     */
    #[JsonProperty('url')]
    public ?string $url;

    /**
     * @var ?array<string> $workspaceIds The ids of the workspaces the endpoint hears, 200 at most. Empty for every one again. Only for an endpoint of the `partner` scope (422 `WebhookFilterRefused` on any other).
     */
    #[JsonProperty('workspaceIds'), ArrayType(['string'])]
    public ?array $workspaceIds;

    /**
     * @param array{
     *   channelIds?: ?array<string>,
     *   description?: ?string,
     *   enabled?: ?bool,
     *   eventTypes?: ?array<value-of<SubscribableWebhookEventType>>,
     *   headers?: ?array<WebhookHeaderChange>,
     *   url?: ?string,
     *   workspaceIds?: ?array<string>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->channelIds = $values['channelIds'] ?? null;
        $this->description = $values['description'] ?? null;
        $this->enabled = $values['enabled'] ?? null;
        $this->eventTypes = $values['eventTypes'] ?? null;
        $this->headers = $values['headers'] ?? null;
        $this->url = $values['url'] ?? null;
        $this->workspaceIds = $values['workspaceIds'] ?? null;
    }
}
