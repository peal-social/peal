<?php

namespace Peal\Partner\Account\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class PartnerChange extends JsonSerializableType
{
    /**
     * @var ?string $accentColor The accent colour, as `#RRGGBB`, with at least 3:1 contrast against white and against `#FAFAF9`. Null removes it.
     */
    #[JsonProperty('accentColor')]
    public ?string $accentColor;

    /**
     * @var ?string $logoUrl The logo's HTTPS address, 2048 characters at most, shown from there on the hosted pages. Null removes it.
     */
    #[JsonProperty('logoUrl')]
    public ?string $logoUrl;

    /**
     * @var ?string $name The partner's name, which its customers read on the hosted pages: from 1 to 80 characters.
     */
    #[JsonProperty('name')]
    public ?string $name;

    /**
     * @var ?array<string> $returnOrigins The origins a hosted page may send a customer back to, 20 at most, in place of the whole list. Each is an origin as browsers write it (`https://app.example.com`).
     */
    #[JsonProperty('returnOrigins'), ArrayType(['string'])]
    public ?array $returnOrigins;

    /**
     * @param array{
     *   accentColor?: ?string,
     *   logoUrl?: ?string,
     *   name?: ?string,
     *   returnOrigins?: ?array<string>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->accentColor = $values['accentColor'] ?? null;
        $this->logoUrl = $values['logoUrl'] ?? null;
        $this->name = $values['name'] ?? null;
        $this->returnOrigins = $values['returnOrigins'] ?? null;
    }
}
