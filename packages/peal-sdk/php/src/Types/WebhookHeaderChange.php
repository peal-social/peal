<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A header in a change of an endpoint's list. Without `value`, it keeps the value the endpoint has under that name.
 */
class WebhookHeaderChange extends JsonSerializableType
{
    /**
     * @var string $name The header's name: an HTTP token of 64 characters at most, neither one Peal sets nor one that changes how the request is delivered.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var ?string $value The header's value: visible ASCII on one line, 1024 characters at most, spaces inside it but at neither end. Write-only: sent with each delivery, never shown again. Left out, the header keeps the value the endpoint has under that name, whatever its case.
     */
    #[JsonProperty('value')]
    public ?string $value;

    /**
     * @param array{
     *   name: string,
     *   value?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->name = $values['name'];
        $this->value = $values['value'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
