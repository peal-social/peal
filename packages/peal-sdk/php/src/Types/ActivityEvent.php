<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * One request that asked to change something in the workspace, as its activity log keeps it. Metadata only: never what the request or its answer carried.
 */
class ActivityEvent extends JsonSerializableType
{
    /**
     * @var ActivityActor $actor Who asked.
     */
    #[JsonProperty('actor')]
    public ActivityActor $actor;

    /**
     * @var ?ActivityApplication $application The key or the OAuth client the request came through. Null for a person in the web app, and on an event whose member closed their account since.
     */
    #[JsonProperty('application')]
    public ?ActivityApplication $application;

    /**
     * @var ?string $errorCode The error's `code` when the request was refused or failed. Null when it succeeded.
     */
    #[JsonProperty('errorCode')]
    public ?string $errorCode;

    /**
     * @var string $id The event's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var bool $impersonated Whether staff acting as the member asked.
     */
    #[JsonProperty('impersonated')]
    public bool $impersonated;

    /**
     * @var array<string, string> $objectIds The ids the request's path named, by name (`postId`, `channelId`).
     */
    #[JsonProperty('objectIds'), ArrayType(['string' => 'string'])]
    public array $objectIds;

    /**
     * @var DateTime $occurredAt When the request was made, in UTC (ISO 8601).
     */
    #[JsonProperty('occurredAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $occurredAt;

    /**
     * @var string $operation What was asked: the endpoint, as `group.endpoint` (`posts.schedule`), the MCP tool, as `mcp.<tool>` (`mcp.create_draft`), or the sign-in service's route, as `auth:<path>` (`auth:/organization/remove-member`).
     */
    #[JsonProperty('operation')]
    public string $operation;

    /**
     * @var ?string $requestId The request's id, as its `X-Request-Id` header gave it. Null when it had none.
     */
    #[JsonProperty('requestId')]
    public ?string $requestId;

    /**
     * @var ?int $status The HTTP status answered. Null when there is none, as for an MCP tool call.
     */
    #[JsonProperty('status')]
    public ?int $status;

    /**
     * @var value-of<ActivityVia> $via How the request authenticated.
     */
    #[JsonProperty('via')]
    public string $via;

    /**
     * @param array{
     *   actor: ActivityActor,
     *   id: string,
     *   impersonated: bool,
     *   objectIds: array<string, string>,
     *   occurredAt: DateTime,
     *   operation: string,
     *   via: value-of<ActivityVia>,
     *   application?: ?ActivityApplication,
     *   errorCode?: ?string,
     *   requestId?: ?string,
     *   status?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->actor = $values['actor'];
        $this->application = $values['application'] ?? null;
        $this->errorCode = $values['errorCode'] ?? null;
        $this->id = $values['id'];
        $this->impersonated = $values['impersonated'];
        $this->objectIds = $values['objectIds'];
        $this->occurredAt = $values['occurredAt'];
        $this->operation = $values['operation'];
        $this->requestId = $values['requestId'] ?? null;
        $this->status = $values['status'] ?? null;
        $this->via = $values['via'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
