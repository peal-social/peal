<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A category a YouTube video can be filed under: `categoryId` takes its `id`.
 */
class YouTubeVideoCategory extends JsonSerializableType
{
    /**
     * @var string $id The category's id on YouTube, which `categoryId` takes.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $title The category's title, in the language asked for.
     */
    #[JsonProperty('title')]
    public string $title;

    /**
     * @param array{
     *   id: string,
     *   title: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->id = $values['id'];
        $this->title = $values['title'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
