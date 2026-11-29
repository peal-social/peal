<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A link that shows one post to people without an account. Its address is given once, when it is made: Peal keeps only a hash of its token.
 */
class ReviewLink extends JsonSerializableType
{
    /**
     * @var value-of<ReviewLinkAccess> $access What whoever opens the link may do.
     */
    #[JsonProperty('access')]
    public string $access;

    /**
     * @var DateTime $createdAt When the link was made, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?string $createdBy The user id of the member who made the link. Null when an API key did.
     */
    #[JsonProperty('createdBy')]
    public ?string $createdBy;

    /**
     * @var DateTime $expiresAt When the link stops working, in UTC (ISO 8601).
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $expiresAt;

    /**
     * @var string $id The review link's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $postId The id of the post the link shows.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var ?DateTime $revokedAt When a member revoked the link, in UTC (ISO 8601). Null while it is not revoked.
     */
    #[JsonProperty('revokedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $revokedAt;

    /**
     * @var value-of<ReviewLinkStatus> $status Where the link stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @param array{
     *   access: value-of<ReviewLinkAccess>,
     *   createdAt: DateTime,
     *   expiresAt: DateTime,
     *   id: string,
     *   postId: string,
     *   status: value-of<ReviewLinkStatus>,
     *   createdBy?: ?string,
     *   revokedAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->access = $values['access'];
        $this->createdAt = $values['createdAt'];
        $this->createdBy = $values['createdBy'] ?? null;
        $this->expiresAt = $values['expiresAt'];
        $this->id = $values['id'];
        $this->postId = $values['postId'];
        $this->revokedAt = $values['revokedAt'] ?? null;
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
