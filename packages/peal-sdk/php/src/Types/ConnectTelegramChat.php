<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A Telegram channel or group to connect, by the member's own bot, made with Telegram's bot for making bots, and the chat it posts in.
 */
class ConnectTelegramChat extends JsonSerializableType
{
    /**
     * @var string $botToken The token of the member's own bot, 128 characters at most. Peal keeps it encrypted and never shows it again.
     */
    #[JsonProperty('botToken')]
    public string $botToken;

    /**
     * @var string $chat The chat the bot posts in: its public name (`@name`), or its id (a channel's or a supergroup's starts with -100). 128 characters at most.
     */
    #[JsonProperty('chat')]
    public string $chat;

    /**
     * @var ?string $channelId The id of the channel to reconnect, as `channels.list` answers it. The bot must reach that channel's chat again. Left out, a new chat is connected, or the same chat is reconnected.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @param array{
     *   botToken: string,
     *   chat: string,
     *   channelId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->botToken = $values['botToken'];
        $this->chat = $values['chat'];
        $this->channelId = $values['channelId'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
