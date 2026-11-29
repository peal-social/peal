<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The fields of a draft's `options` on a channel of this platform, and the rules between them. Both empty where the platform takes no options.
 */
class PlatformCapabilitiesOptions extends JsonSerializableType
{
    /**
     * @var array<OptionConstraint> $constraints The rules between the options.
     */
    #[JsonProperty('constraints'), ArrayType([OptionConstraint::class])]
    public array $constraints;

    /**
     * @var array<FieldDescription> $fields The options a post takes there, field by field.
     */
    #[JsonProperty('fields'), ArrayType([FieldDescription::class])]
    public array $fields;

    /**
     * @param array{
     *   constraints: array<OptionConstraint>,
     *   fields: array<FieldDescription>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->constraints = $values['constraints'];
        $this->fields = $values['fields'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
