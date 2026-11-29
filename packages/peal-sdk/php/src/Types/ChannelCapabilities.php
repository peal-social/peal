<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a post on one channel may hold: its platform's rules, and what its account narrows in them.
 */
class ChannelCapabilities extends JsonSerializableType
{
    /**
     * @var AccountStanding $account What the channel's own account narrows, read from the platform now, or why it could not be read.
     */
    #[JsonProperty('account')]
    public AccountStanding $account;

    /**
     * @var PlatformCapabilities $capabilities The rules of the channel's platform.
     */
    #[JsonProperty('capabilities')]
    public PlatformCapabilities $capabilities;

    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @param array{
     *   account: AccountStanding,
     *   capabilities: PlatformCapabilities,
     *   channelId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->account = $values['account'];
        $this->capabilities = $values['capabilities'];
        $this->channelId = $values['channelId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
