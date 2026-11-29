<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A company page a LinkedIn post names. LinkedIn links it where the post's text holds `@` followed by its name.
 */
class LinkedInMention extends JsonSerializableType
{
    /**
     * @var string $name The page's full name, exactly as the `linkedinOrganizations` lookup answers it, 200 UTF-16 code units at most.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var string $urn The page's URN, `urn:li:organization:<id>`, 64 characters at most.
     */
    #[JsonProperty('urn')]
    public string $urn;

    /**
     * @param array{
     *   name: string,
     *   urn: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->name = $values['name'];
        $this->urn = $values['urn'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
