<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A board of a Pinterest account: `boardId` takes its `id`.
 */
class PinterestBoard extends JsonSerializableType
{
    /**
     * @var string $id The board's id on Pinterest, which `boardId` takes.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The board's name.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var ?string $privacy Who can see the board, as Pinterest says: PUBLIC or PROTECTED. Null when Pinterest does not say.
     */
    #[JsonProperty('privacy')]
    public ?string $privacy;

    /**
     * @param array{
     *   id: string,
     *   name: string,
     *   privacy?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->id = $values['id'];
        $this->name = $values['name'];
        $this->privacy = $values['privacy'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
