<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The API key or the OAuth client a request came through.
 */
class ActivityApplication extends JsonSerializableType
{
    /**
     * @var string $id The key's id, or the OAuth client's `client_id`.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $name The name the key or the client had then. Null when it had none.
     */
    #[JsonProperty('name')]
    public ?string $name;

    /**
     * @param array{
     *   id: string,
     *   name?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->id = $values['id'];
        $this->name = $values['name'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
