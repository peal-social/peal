<?php

namespace Peal\Channels\ConnectLinks\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\ChannelConnection;
use Peal\Types\ConnectLinkLocale;
use Peal\Types\Platform;
use Peal\Core\Types\ArrayType;

class NewConnectLink extends JsonSerializableType
{
    /**
     * @var ?string $channelId The id of a channel to reconnect, as `channels.list` answers it, instead of connecting a new account: only a sign-in to the channel's own account goes through.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @var ?value-of<ChannelConnection> $connection The way in, on the platforms that have several: for Instagram, Instagram Login or Facebook Login; for LinkedIn, the member's profile or the company pages they manage. Left out, the server's first. With several platforms, it applies to the one it belongs to.
     */
    #[JsonProperty('connection')]
    public ?string $connection;

    /**
     * @var ?int $expiresInHours How long the link works, in hours, from 1 to 720. 168 when left out.
     */
    #[JsonProperty('expiresInHours')]
    public ?int $expiresInHours;

    /**
     * @var ?value-of<ConnectLinkLocale> $locale The language the hosted page opens in. Left out, the visitor's own.
     */
    #[JsonProperty('locale')]
    public ?string $locale;

    /**
     * @var ?value-of<Platform> $platform The platform the link connects. Give it or `platforms`, never both.
     */
    #[JsonProperty('platform')]
    public ?string $platform;

    /**
     * @var ?array<value-of<Platform>> $platforms Several platforms the link connects, each once, in the order its page offers them. Give it or `platform`, never both; only one with `channelId`.
     */
    #[JsonProperty('platforms'), ArrayType(['string'])]
    public ?array $platforms;

    /**
     * @var ?string $returnUrl Where the hosted page sends people once done, 2048 characters at most. Its origin must be one the workspace's partner account registered.
     */
    #[JsonProperty('returnUrl')]
    public ?string $returnUrl;

    /**
     * @param array{
     *   channelId?: ?string,
     *   connection?: ?value-of<ChannelConnection>,
     *   expiresInHours?: ?int,
     *   locale?: ?value-of<ConnectLinkLocale>,
     *   platform?: ?value-of<Platform>,
     *   platforms?: ?array<value-of<Platform>>,
     *   returnUrl?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->connection = $values['connection'] ?? null;
        $this->expiresInHours = $values['expiresInHours'] ?? null;
        $this->locale = $values['locale'] ?? null;
        $this->platform = $values['platform'] ?? null;
        $this->platforms = $values['platforms'] ?? null;
        $this->returnUrl = $values['returnUrl'] ?? null;
    }
}
