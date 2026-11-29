<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class AccountRestrictionOptionNeedsReconnect extends JsonSerializableType
{
    /**
     * @var string $field The option refused until the channel is connected again, to grant what it needs.
     */
    #[JsonProperty('field')]
    public string $field;

    /**
     * @param array{
     *   field: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->field = $values['field'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
