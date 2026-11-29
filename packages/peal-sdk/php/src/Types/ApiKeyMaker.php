<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The member who made an API key.
 */
class ApiKeyMaker extends JsonSerializableType
{
    /**
     * @var string $id The member's user id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The name the member goes by.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @param array{
     *   id: string,
     *   name: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->id = $values['id'];
        $this->name = $values['name'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
