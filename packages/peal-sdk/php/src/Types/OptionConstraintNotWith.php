<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class OptionConstraintNotWith extends JsonSerializableType
{
    /**
     * @var string $field The yes-or-no option the rule is about.
     */
    #[JsonProperty('field')]
    public string $field;

    /**
     * @var string $other The option that must not have `value` while `field` is true.
     */
    #[JsonProperty('other')]
    public string $other;

    /**
     * @var string $value The value `other` must not have.
     */
    #[JsonProperty('value')]
    public string $value;

    /**
     * @param array{
     *   field: string,
     *   other: string,
     *   value: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->field = $values['field'];
        $this->other = $values['other'];
        $this->value = $values['value'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
