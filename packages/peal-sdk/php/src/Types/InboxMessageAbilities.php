<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a channel can do with its direct messages: read its conversations, and answer one.
 */
class InboxMessageAbilities extends JsonSerializableType
{
    /**
     * @var value-of<InboxAbilityStanding> $read Whether Peal can read the channel's conversations.
     */
    #[JsonProperty('read')]
    public string $read;

    /**
     * @var value-of<InboxAbilityStanding> $send Whether the account can answer a conversation from Peal.
     */
    #[JsonProperty('send')]
    public string $send;

    /**
     * @param array{
     *   read: value-of<InboxAbilityStanding>,
     *   send: value-of<InboxAbilityStanding>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->read = $values['read'];
        $this->send = $values['send'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
