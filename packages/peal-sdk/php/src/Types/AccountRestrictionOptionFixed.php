<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class AccountRestrictionOptionFixed extends JsonSerializableType
{
    /**
     * @var string $field The yes-or-no option fixed.
     */
    #[JsonProperty('field')]
    public string $field;

    /**
     * @var bool $value The one value the option takes on this channel.
     */
    #[JsonProperty('value')]
    public bool $value;

    /**
     * @param array{
     *   field: string,
     *   value: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->field = $values['field'];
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
