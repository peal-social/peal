<?php

namespace Peal\Channels\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\ChannelConnection;
use Peal\Core\Json\JsonProperty;

class ConnectChannel extends JsonSerializableType
{
    /**
     * @var ?value-of<ChannelConnection> $connection The way in, on the platforms that have several. On Instagram: Instagram Login, Facebook Login or Meta's Unified login. On LinkedIn: the member's profile or the pages they administer. Left out, the server's first way for the platform (`instagramConnections`, `linkedinConnections` in `channels.platforms`). Ignored on other platforms.
     */
    #[JsonProperty('connection')]
    public ?string $connection;

    /**
     * @var ?string $handle Bluesky: the account's handle, such as "harbour.bsky.social", its DID, or its server's address, so the sign-in page knows it. 256 characters at most.
     */
    #[JsonProperty('handle')]
    public ?string $handle;

    /**
     * @var ?string $instance Mastodon: the instance the account lives on, as "mastodon.example" or "https://mastodon.example". 256 characters at most.
     */
    #[JsonProperty('instance')]
    public ?string $instance;

    /**
     * @param array{
     *   connection?: ?value-of<ChannelConnection>,
     *   handle?: ?string,
     *   instance?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->connection = $values['connection'] ?? null;
        $this->handle = $values['handle'] ?? null;
        $this->instance = $values['instance'] ?? null;
    }
}
