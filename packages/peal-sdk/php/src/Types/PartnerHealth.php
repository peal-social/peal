<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of a partner's customers, each with what needs attention.
 */
class PartnerHealth extends JsonSerializableType
{
    /**
     * @var ?PartnerHealthAccount $account The partner account as a whole, on the first page only. Null on the others.
     */
    #[JsonProperty('account')]
    public ?PartnerHealthAccount $account;

    /**
     * @var ?string $next What to pass as `before` for the next page. Null on the last page.
     */
    #[JsonProperty('next')]
    public ?string $next;

    /**
     * @var int $total How many workspaces the partner owns.
     */
    #[JsonProperty('total')]
    public int $total;

    /**
     * @var array<CustomerHealth> $workspaces The page's workspaces, each with what needs attention.
     */
    #[JsonProperty('workspaces'), ArrayType([CustomerHealth::class])]
    public array $workspaces;

    /**
     * @param array{
     *   total: int,
     *   workspaces: array<CustomerHealth>,
     *   account?: ?PartnerHealthAccount,
     *   next?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->account = $values['account'] ?? null;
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
