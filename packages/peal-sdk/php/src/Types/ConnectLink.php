<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A link that lets whoever owns a social account connect it to the workspace on a hosted page, without a Peal account. Its token is never shown again: only the address answered when it was created holds it.
 */
class ConnectLink extends JsonSerializableType
{
    /**
     * @var ?string $channelId The id of the channel the link reconnects. Null when it connects a new account.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @var array<string> $channelIds The ids of the channels the link connected or reconnected: every one once `completed`, and, for a link of several platforms, those connected so far.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var array<value-of<Platform>> $connectedPlatforms The platforms of `platforms` the link connected so far.
     */
    #[JsonProperty('connectedPlatforms'), ArrayType(['string'])]
    public array $connectedPlatforms;

    /**
     * @var ?DateTime $completedAt When the link was used or revoked, in UTC (ISO 8601). Null while it waits, and once it expired.
     */
    #[JsonProperty('completedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $completedAt;

    /**
     * @var DateTime $createdAt When the link was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var DateTime $expiresAt When the link stops working, in UTC (ISO 8601).
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $expiresAt;

    /**
     * @var ?DateTime $failedAt When the link's last sign-in failed, in UTC (ISO 8601), if one failed since it last worked. Null otherwise.
     */
    #[JsonProperty('failedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $failedAt;

    /**
     * @var ?value-of<HostedConnectFailure> $failure How the link's last sign-in failed, if one failed since it last worked. Null otherwise.
     */
    #[JsonProperty('failure')]
    public ?string $failure;

    /**
     * @var string $id The connect link's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var value-of<Platform> $platform The first of `platforms`.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var array<value-of<Platform>> $platforms Every platform the link connects, each once, in the order its page offers them.
     */
    #[JsonProperty('platforms'), ArrayType(['string'])]
    public array $platforms;

    /**
     * @var ?string $returnUrl Where the hosted page sends people once done. Null when the link has none.
     */
    #[JsonProperty('returnUrl')]
    public ?string $returnUrl;

    /**
     * @var value-of<ConnectLinkStatus> $status Where the link stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   connectedPlatforms: array<value-of<Platform>>,
     *   createdAt: DateTime,
     *   expiresAt: DateTime,
     *   id: string,
     *   platform: value-of<Platform>,
     *   platforms: array<value-of<Platform>>,
     *   status: value-of<ConnectLinkStatus>,
     *   channelId?: ?string,
     *   completedAt?: ?DateTime,
     *   failedAt?: ?DateTime,
     *   failure?: ?value-of<HostedConnectFailure>,
     *   returnUrl?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->channelIds = $values['channelIds'];
        $this->connectedPlatforms = $values['connectedPlatforms'];
        $this->completedAt = $values['completedAt'] ?? null;
        $this->createdAt = $values['createdAt'];
        $this->expiresAt = $values['expiresAt'];
        $this->failedAt = $values['failedAt'] ?? null;
        $this->failure = $values['failure'] ?? null;
        $this->id = $values['id'];
        $this->platform = $values['platform'];
        $this->platforms = $values['platforms'];
        $this->returnUrl = $values['returnUrl'] ?? null;
        $this->status = $values['status'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
