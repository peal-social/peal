<?php

namespace Peal\Partner\Account\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class OpenPartner extends JsonSerializableType
{
    /**
     * @var string $name The partner's name, which its customers read on the hosted pages: from 1 to 80 characters.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @param array{
     *   name: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->name = $values['name'];
    }
}
