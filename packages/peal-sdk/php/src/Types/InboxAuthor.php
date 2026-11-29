<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Who wrote a comment, as their platform shows them publicly. Peal reads and keeps nothing else of them.
 */
class InboxAuthor extends JsonSerializableType
{
    /**
     * @var ?string $displayName The name they show. Null when the platform gives none, as on LinkedIn.
     */
    #[JsonProperty('displayName')]
    public ?string $displayName;

    /**
     * @var string $handle Their handle on the platform. Empty where the platform gives none, as on Facebook.
     */
    #[JsonProperty('handle')]
    public string $handle;

    /**
     * @var string $platformId Their id on the platform. On LinkedIn, a URN: `urn:li:person:…`, or `urn:li:organization:…` for a page.
     */
    #[JsonProperty('platformId')]
    public string $platformId;

    /**
     * @param array{
     *   handle: string,
     *   platformId: string,
     *   displayName?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->displayName = $values['displayName'] ?? null;
        $this->handle = $values['handle'];
        $this->platformId = $values['platformId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
