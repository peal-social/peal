<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the workspaces a partner owns, newest first.
 */
class CustomerWorkspacePage extends JsonSerializableType
{
    /**
     * @var ?string $next What to pass as `before` for the next page. Null on the last page.
     */
    #[JsonProperty('next')]
    public ?string $next;

    /**
     * @var int $total How many workspaces the filters find in all.
     */
    #[JsonProperty('total')]
    public int $total;

    /**
     * @var array<CustomerWorkspace> $workspaces The page's workspaces, newest first.
     */
    #[JsonProperty('workspaces'), ArrayType([CustomerWorkspace::class])]
    public array $workspaces;

    /**
     * @param array{
     *   total: int,
     *   workspaces: array<CustomerWorkspace>,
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
