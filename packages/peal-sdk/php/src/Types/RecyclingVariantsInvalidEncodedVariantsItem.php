<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class RecyclingVariantsInvalidEncodedVariantsItem extends JsonSerializableType
{
    /**
     * @var int $variant The variant's place in the list, from 1.
     */
    #[JsonProperty('variant')]
    public int $variant;

    /**
     * @var array<ContentViolation> $violations Every rule the post breaks with this variant, as scheduling it would answer them.
     */
    #[JsonProperty('violations'), ArrayType([ContentViolation::class])]
    public array $violations;

    /**
     * @param array{
     *   variant: int,
     *   violations: array<ContentViolation>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->variant = $values['variant'];
        $this->violations = $values['violations'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
