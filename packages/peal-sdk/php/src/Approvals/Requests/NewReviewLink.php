<?php

namespace Peal\Approvals\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\ReviewLinkAccess;
use Peal\Core\Json\JsonProperty;

class NewReviewLink extends JsonSerializableType
{
    /**
     * @var value-of<ReviewLinkAccess> $access What whoever opens the link may do. An API key or an OAuth client may not make a link that approves.
     */
    #[JsonProperty('access')]
    public string $access;

    /**
     * @var ?int $expiresInHours How many hours the link works, from 1 to 2160 (90 days). 336 (14 days) when left out.
     */
    #[JsonProperty('expiresInHours')]
    public ?int $expiresInHours;

    /**
     * @param array{
     *   access: value-of<ReviewLinkAccess>,
     *   expiresInHours?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->access = $values['access'];
        $this->expiresInHours = $values['expiresInHours'] ?? null;
    }
}
