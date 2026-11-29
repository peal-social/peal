<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The billing account a workspace is on: who pays for it, a person or a partner, across every workspace of the account, which share one plan and count their channels together. The billing workspace holds the subscription.
 */
class BillingAccount extends JsonSerializableType
{
    /**
     * @var string $billingWorkspaceId The id of the workspace that bills the account, where its plan is ordered.
     */
    #[JsonProperty('billingWorkspaceId')]
    public string $billingWorkspaceId;

    /**
     * @var ?string $billingWorkspaceName The billing workspace's name, for a member of it. Null for anyone else.
     */
    #[JsonProperty('billingWorkspaceName')]
    public ?string $billingWorkspaceName;

    /**
     * @var string $id The billing account's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var array<AccountWorkspace> $otherWorkspaces The account's other workspaces that the reader is a member of.
     */
    #[JsonProperty('otherWorkspaces'), ArrayType([AccountWorkspace::class])]
    public array $otherWorkspaces;

    /**
     * @var bool $partner Whether the account is a partner's: its home workspace and the workspaces it owns.
     */
    #[JsonProperty('partner')]
    public bool $partner;

    /**
     * @var bool $payer Whether the reader pays for the account.
     */
    #[JsonProperty('payer')]
    public bool $payer;

    /**
     * @var ?BillingTransfer $transfer The open offer to hand this workspace to another payer, shown to the payer and to the owner it is offered to. Null otherwise.
     */
    #[JsonProperty('transfer')]
    public ?BillingTransfer $transfer;

    /**
     * @var int $workspaces How many workspaces the account holds, this one included.
     */
    #[JsonProperty('workspaces')]
    public int $workspaces;

    /**
     * @param array{
     *   billingWorkspaceId: string,
     *   id: string,
     *   otherWorkspaces: array<AccountWorkspace>,
     *   partner: bool,
     *   payer: bool,
     *   workspaces: int,
     *   billingWorkspaceName?: ?string,
     *   transfer?: ?BillingTransfer,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->billingWorkspaceId = $values['billingWorkspaceId'];
        $this->billingWorkspaceName = $values['billingWorkspaceName'] ?? null;
        $this->id = $values['id'];
        $this->otherWorkspaces = $values['otherWorkspaces'];
        $this->partner = $values['partner'];
        $this->payer = $values['payer'];
        $this->transfer = $values['transfer'] ?? null;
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
