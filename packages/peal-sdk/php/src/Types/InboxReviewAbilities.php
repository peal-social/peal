<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a location's channel can do about its reviews: read them, answer one, delete the location's reply.
 */
class InboxReviewAbilities extends JsonSerializableType
{
    /**
     * @var value-of<InboxAbilityStanding> $read Whether Peal can read the location's reviews.
     */
    #[JsonProperty('read')]
    public string $read;

    /**
     * @var value-of<InboxAbilityStanding> $reply Whether the location can answer a review from Peal.
     */
    #[JsonProperty('reply')]
    public string $reply;

    /**
     * @var value-of<InboxAbilityStanding> $withdraw Whether the location's reply to a review can be deleted from Peal.
     */
    #[JsonProperty('withdraw')]
    public string $withdraw;

    /**
     * @param array{
     *   read: value-of<InboxAbilityStanding>,
     *   reply: value-of<InboxAbilityStanding>,
     *   withdraw: value-of<InboxAbilityStanding>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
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
