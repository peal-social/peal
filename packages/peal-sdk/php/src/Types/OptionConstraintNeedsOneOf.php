<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class OptionConstraintNeedsOneOf extends JsonSerializableType
{
    /**
     * @var string $field The yes-or-no option the rule is about.
     */
    #[JsonProperty('field')]
    public string $field;

    /**
     * @var array<string> $oneOf The yes-or-no options one of which must be true while `field` is true.
     */
    #[JsonProperty('oneOf'), ArrayType(['string'])]
    public array $oneOf;

    /**
     * @param array{
     *   field: string,
     *   oneOf: array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->field = $values['field'];
        $this->oneOf = $values['oneOf'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
