<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A Discord channel to connect, by its webhook's address, as the channel's settings give it (Integrations, Webhooks, Copy Webhook URL).
 */
class ConnectDiscordChat extends JsonSerializableType
{
    /**
     * @var ?string $channelId The id of the channel to reconnect, as `channels.list` answers it. The webhook must post in that channel's Discord channel. Left out, a new chat is connected, or the one the webhook posts in is reconnected.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @var string $webhookUrl The webhook's address, `https://discord.com/api/webhooks/<id>/<token>`, 512 characters at most. Peal keeps it encrypted and never shows it again.
     */
    #[JsonProperty('webhookUrl')]
    public string $webhookUrl;

    /**
     * @param array{
     *   webhookUrl: string,
     *   channelId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->webhookUrl = $values['webhookUrl'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
