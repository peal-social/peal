<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Each inbox ability's standing on one channel.
 */
class InboxAbilities extends JsonSerializableType
{
    /**
     * @var value-of<InboxAbilityStanding> $delete Whether the account can delete someone else's comment.
     */
    #[JsonProperty('delete')]
    public string $delete;

    /**
     * @var value-of<InboxAbilityStanding> $hide Whether the account can hide a comment under its own post.
     */
    #[JsonProperty('hide')]
    public string $hide;

    /**
     * @var value-of<InboxAbilityStanding> $like Whether the account can like a comment.
     */
    #[JsonProperty('like')]
    public string $like;

    /**
     * @var value-of<InboxAbilityStanding> $privateReply Whether the account can send a comment's author its one private message: on Instagram and Facebook Pages, where the server reads the platform's direct messages and the workspace turned the channel's on.
     */
    #[JsonProperty('privateReply')]
    public string $privateReply;

    /**
     * @var value-of<InboxAbilityStanding> $read Whether Peal can read the comments under the channel's posts.
     */
    #[JsonProperty('read')]
    public string $read;

    /**
     * @var value-of<InboxAbilityStanding> $reply Whether the account can answer a comment in public.
     */
    #[JsonProperty('reply')]
    public string $reply;

    /**
     * @var value-of<InboxAbilityStanding> $withdraw Whether the account can delete from the platform a reply sent from Peal.
     */
    #[JsonProperty('withdraw')]
    public string $withdraw;

    /**
     * @param array{
     *   delete: value-of<InboxAbilityStanding>,
     *   hide: value-of<InboxAbilityStanding>,
     *   like: value-of<InboxAbilityStanding>,
     *   privateReply: value-of<InboxAbilityStanding>,
     *   read: value-of<InboxAbilityStanding>,
     *   reply: value-of<InboxAbilityStanding>,
     *   withdraw: value-of<InboxAbilityStanding>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->delete = $values['delete'];
        $this->hide = $values['hide'];
        $this->like = $values['like'];
        $this->privateReply = $values['privateReply'];
        $this->read = $values['read'];
        $this->reply = $values['reply'];
        $this->withdraw = $values['withdraw'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
