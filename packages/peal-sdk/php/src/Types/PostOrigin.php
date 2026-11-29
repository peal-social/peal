<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post was created or scheduled: through what, and which one.
 */
class PostOrigin extends JsonSerializableType
{
    /**
     * @var ?string $id The API key's id (`apiKey`) or the OAuth client's (`application`). Null for `web`.
     */
    #[JsonProperty('id')]
    public ?string $id;

    /**
     * @var ?string $name What the key or the application was called at the time. Null when it had no name, and for `web`.
     */
    #[JsonProperty('name')]
    public ?string $name;

    /**
     * @var value-of<PostOriginVia> $via What the request came through.
     */
    #[JsonProperty('via')]
    public string $via;

    /**
     * @param array{
     *   via: value-of<PostOriginVia>,
     *   id?: ?string,
     *   name?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->id = $values['id'] ?? null;
        $this->name = $values['name'] ?? null;
        $this->via = $values['via'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
