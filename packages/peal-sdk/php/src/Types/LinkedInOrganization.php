<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A LinkedIn page a post can name: a mention takes its `name`, as it is, and its `urn`.
 */
class LinkedInOrganization extends JsonSerializableType
{
    /**
     * @var string $name The page's full name. A mention takes it exactly as it is.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var string $urn The page's URN, `urn:li:organization:<id>`, which a mention takes.
     */
    #[JsonProperty('urn')]
    public string $urn;

    /**
     * @var ?string $vanityName The name in the page's address. Null when LinkedIn gives none.
     */
    #[JsonProperty('vanityName')]
    public ?string $vanityName;

    /**
     * @param array{
     *   name: string,
     *   urn: string,
     *   vanityName?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->name = $values['name'];
        $this->urn = $values['urn'];
        $this->vanityName = $values['vanityName'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
