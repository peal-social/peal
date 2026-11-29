<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Who commented on a post, or decided on its approval.
 */
class Reviewer extends JsonSerializableType
{
    /**
     * @var value-of<ReviewerKind> $kind What kind of reviewer this is.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var ?string $linkId The id of the review link a visitor came through. Null for other reviewers, and to whoever reads through a review link.
     */
    #[JsonProperty('linkId')]
    public ?string $linkId;

    /**
     * @var ?string $name A member's name, or the name a visitor gave. Null for an API key, for a member who is gone, and for a visitor's name once Peal no longer keeps it (24 months).
     */
    #[JsonProperty('name')]
    public ?string $name;

    /**
     * @var ?string $userId The member's user id. Null for other reviewers, for a member who is gone, and to whoever reads through a review link.
     */
    #[JsonProperty('userId')]
    public ?string $userId;

    /**
     * @param array{
     *   kind: value-of<ReviewerKind>,
     *   linkId?: ?string,
     *   name?: ?string,
     *   userId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->kind = $values['kind'];
        $this->linkId = $values['linkId'] ?? null;
        $this->name = $values['name'] ?? null;
        $this->userId = $values['userId'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
