<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A section of a Pinterest board: `boardSectionId` takes its `id`.
 */
class PinterestBoardSection extends JsonSerializableType
{
    /**
     * @var string $id The section's id on Pinterest, which `boardSectionId` takes.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The section's name.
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
