<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Union;

/**
 * What was said in a file of the media library, as the provider wrote it.
 */
class Transcript extends JsonSerializableType
{
    /**
     * @var bool $descriptionSaved Whether the transcript is now the file's description: it was asked for, and short enough for one.
     */
    #[JsonProperty('descriptionSaved')]
    public bool $descriptionSaved;

    /**
     * @var (
     *    float
     *   |value-of<NonFiniteNumber>
     * )|null $durationSeconds How long the audio lasts, in seconds, or null when the provider does not say.
     */
    #[JsonProperty('durationSeconds'), Union('float', 'string', 'null')]
    public float|string|null $durationSeconds;

    /**
     * @var ?string $language The language spoken, as the provider names it, or null when it does not say.
     */
    #[JsonProperty('language')]
    public ?string $language;

    /**
     * @var string $text What is said in the file, as the provider wrote it.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   descriptionSaved: bool,
     *   text: string,
     *   durationSeconds?: (
     *    float
     *   |value-of<NonFiniteNumber>
     * )|null,
     *   language?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->descriptionSaved = $values['descriptionSaved'];
        $this->durationSeconds = $values['durationSeconds'] ?? null;
        $this->language = $values['language'] ?? null;
        $this->text = $values['text'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
