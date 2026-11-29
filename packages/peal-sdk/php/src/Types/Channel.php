<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * An account or a website connected to the workspace. Its tokens are never shown.
 */
class Channel extends JsonSerializableType
{
    /**
     * @var ?string $avatarUrl The address of the account's picture, as the platform serves it. Null when there is none.
     */
    #[JsonProperty('avatarUrl')]
    public ?string $avatarUrl;

    /**
     * @var ?value-of<ChannelConnection> $connection How an Instagram channel reaches its account (Instagram Login, a Facebook Page or Meta's Unified login), or what a LinkedIn channel posts as (a member's profile or a company page). Null on other platforms.
     */
    #[JsonProperty('connection')]
    public ?string $connection;

    /**
     * @var ?string $displayName The account's name, when the platform shows one besides the handle. Null otherwise.
     */
    #[JsonProperty('displayName')]
    public ?string $displayName;

    /**
     * @var string $handle The account's handle on its platform. For a WordPress site, its home page's address without the scheme.
     */
    #[JsonProperty('handle')]
    public string $handle;

    /**
     * @var string $id The channel's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $label The name the workspace gave the channel, shown in Peal beside the handle and sent to no platform. Null when it gave none.
     */
    #[JsonProperty('label')]
    public ?string $label;

    /**
     * @var value-of<ChannelPlatform> $platform What the channel connects to: a social network, whose channels take posts, or a website, whose channels take articles.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var ChannelStatus $status Whether the channel posts.
     */
    #[JsonProperty('status')]
    public ChannelStatus $status;

    /**
     * @var ?DateTime $tokenExpiresAt When the account's token stops working, in UTC (ISO 8601), for a token the platform does not let Peal renew: reconnect the account before then. Null when the token renews itself or never expires.
     */
    #[JsonProperty('tokenExpiresAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $tokenExpiresAt;

    /**
     * @param array{
     *   handle: string,
     *   id: string,
     *   platform: value-of<ChannelPlatform>,
     *   status: ChannelStatus,
     *   avatarUrl?: ?string,
     *   connection?: ?value-of<ChannelConnection>,
     *   displayName?: ?string,
     *   label?: ?string,
     *   tokenExpiresAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->avatarUrl = $values['avatarUrl'] ?? null;
        $this->connection = $values['connection'] ?? null;
        $this->displayName = $values['displayName'] ?? null;
        $this->handle = $values['handle'];
        $this->id = $values['id'];
        $this->label = $values['label'] ?? null;
        $this->platform = $values['platform'];
        $this->status = $values['status'];
        $this->tokenExpiresAt = $values['tokenExpiresAt'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
