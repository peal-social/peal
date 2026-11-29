<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The partner account a partner key belongs to.
 */
class CredentialPartner extends JsonSerializableType
{
    /**
     * @var string $id The partner account's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The partner account's name.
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
