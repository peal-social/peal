<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use Peal\Core\Types\Union;

/**
 * A field of a platform's options, or of a lookup's input. A property that is null does not apply to the field.
 */
class FieldDescription extends JsonSerializableType
{
    /**
     * @var array<string> $contentTypes The types of file a `media` field may name, as `image/jpeg`. Empty for any other type.
     */
    #[JsonProperty('contentTypes'), ArrayType(['string'])]
    public array $contentTypes;

    /**
     * @var array<string> $forbiddenCharacters Characters refused anywhere in a text.
     */
    #[JsonProperty('forbiddenCharacters'), ArrayType(['string'])]
    public array $forbiddenCharacters;

    /**
     * @var (
     *    bool
     *   |float
     *   |string
     * )|null $ifLeftOut What the platform does when the field is left out. Null when it says nothing.
     */
    #[JsonProperty('ifLeftOut'), Union('bool', 'float', 'string', 'null')]
    public bool|float|string|null $ifLeftOut;

    /**
     * @var ?value-of<LookupName> $lookup The lookup that answers the values the field takes on an account. Null when there is none.
     */
    #[JsonProperty('lookup')]
    public ?string $lookup;

    /**
     * @var ?int $maxByteSize The largest file a `media` field may name, in bytes.
     */
    #[JsonProperty('maxByteSize')]
    public ?int $maxByteSize;

    /**
     * @var ?int $maxLength The longest text, in code points. For a `textList`, the length of all its texts together, as the platform counts them.
     */
    #[JsonProperty('maxLength')]
    public ?int $maxLength;

    /**
     * @var ?int $maximum The largest whole number. For a `mentionList`, the most accounts it names; for a `textList`, the most texts it holds.
     */
    #[JsonProperty('maximum')]
    public ?int $maximum;

    /**
     * @var ?int $minimum The smallest whole number.
     */
    #[JsonProperty('minimum')]
    public ?int $minimum;

    /**
     * @var string $name The field's name, as the options or the lookup's input write it.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var ?string $pattern A regular expression the whole text matches. For a `textList`, each of its texts matches it.
     */
    #[JsonProperty('pattern')]
    public ?string $pattern;

    /**
     * @var bool $required For an option, whether scheduling the post needs it (a draft may lack it). For a lookup's input, whether running the lookup needs it.
     */
    #[JsonProperty('required')]
    public bool $required;

    /**
     * @var value-of<FieldType> $type What the field holds.
     */
    #[JsonProperty('type')]
    public string $type;

    /**
     * @var array<string> $values The values a `choice` field takes. Empty for any other type.
     */
    #[JsonProperty('values'), ArrayType(['string'])]
    public array $values;

    /**
     * @param array{
     *   contentTypes: array<string>,
     *   forbiddenCharacters: array<string>,
     *   name: string,
     *   required: bool,
     *   type: value-of<FieldType>,
     *   values: array<string>,
     *   ifLeftOut?: (
     *    bool
     *   |float
     *   |string
     * )|null,
     *   lookup?: ?value-of<LookupName>,
     *   maxByteSize?: ?int,
     *   maxLength?: ?int,
     *   maximum?: ?int,
     *   minimum?: ?int,
     *   pattern?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->contentTypes = $values['contentTypes'];
        $this->forbiddenCharacters = $values['forbiddenCharacters'];
        $this->ifLeftOut = $values['ifLeftOut'] ?? null;
        $this->lookup = $values['lookup'] ?? null;
        $this->maxByteSize = $values['maxByteSize'] ?? null;
        $this->maxLength = $values['maxLength'] ?? null;
        $this->maximum = $values['maximum'] ?? null;
        $this->minimum = $values['minimum'] ?? null;
        $this->name = $values['name'];
        $this->pattern = $values['pattern'] ?? null;
        $this->required = $values['required'];
        $this->type = $values['type'];
        $this->values = $values['values'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
