<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of a partner's workspaces and what each used.
 */
class TenantUsagePage extends JsonSerializableType
{
    /**
     * @var ?string $next What to pass as `before` for the next page. Null on the last page.
     */
    #[JsonProperty('next')]
    public ?string $next;

    /**
     * @var int $total How many workspaces the partner owns, its home workspace left out.
     */
    #[JsonProperty('total')]
    public int $total;

    /**
     * @var array<TenantUsage> $workspaces The page's workspaces, newest first, as the list of the partner's workspaces orders them. The home workspace comes first, on the first page only.
     */
    #[JsonProperty('workspaces'), ArrayType([TenantUsage::class])]
    public array $workspaces;

    /**
     * @param array{
     *   total: int,
     *   workspaces: array<TenantUsage>,
     *   next?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->next = $values['next'] ?? null;
        $this->total = $values['total'];
        $this->workspaces = $values['workspaces'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
