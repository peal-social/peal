<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * One published post promoted as an ad on one ad account, made through Peal, with what it commits against the account's monthly ceiling.
 */
class Boost extends JsonSerializableType
{
    /**
     * @var string $accountId The id of the ad account the boost spends from.
     */
    #[JsonProperty('accountId')]
    public string $accountId;

    /**
     * @var BoostAudience $audience Who the boost is shown to.
     */
    #[JsonProperty('audience')]
    public BoostAudience $audience;

    /**
     * @var ?string $beneficiary Who benefits from the ad; null when it was not given.
     */
    #[JsonProperty('beneficiary')]
    public ?string $beneficiary;

    /**
     * @var BoostBudget $budget The boost's budget.
     */
    #[JsonProperty('budget')]
    public BoostBudget $budget;

    /**
     * @var string $channelId The id of the channel the post is boosted on.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var int $committed The most the boost can cost, in the account's currency's minor units, counted against the monthly ceiling. It only goes down: once stopped, to what the boost can have cost.
     */
    #[JsonProperty('committed')]
    public int $committed;

    /**
     * @var DateTime $createdAt When the boost was asked for, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $currency The budget's currency, the ad account's: an ISO 4217 code in capitals.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @var DateTime $endsAt When the run ends, in UTC (ISO 8601).
     */
    #[JsonProperty('endsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $endsAt;

    /**
     * @var ?value-of<BoostFailureReason> $failureReason Why the boost failed; null unless `state` is `failed`.
     */
    #[JsonProperty('failureReason')]
    public ?string $failureReason;

    /**
     * @var string $id The boost's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $networkCode The network's own code for its refusal; null otherwise.
     */
    #[JsonProperty('networkCode')]
    public ?string $networkCode;

    /**
     * @var value-of<BoostObjective> $objective What the boost is for: `engagement`, more people reacting to the post. Others may join it.
     */
    #[JsonProperty('objective')]
    public string $objective;

    /**
     * @var ?string $payer Who pays for the ad; null when it was not given.
     */
    #[JsonProperty('payer')]
    public ?string $payer;

    /**
     * @var value-of<BoostPlatform> $platform Where the ad shows: `facebook` for a Facebook Page's post, `instagram` for an Instagram account's.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var string $postId The id of the boosted post.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var DateTime $startsAt When the run starts, in UTC (ISO 8601).
     */
    #[JsonProperty('startsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $startsAt;

    /**
     * @var value-of<BoostState> $state Where the boost stands.
     */
    #[JsonProperty('state')]
    public string $state;

    /**
     * @var DateTime $stateAt Since when the boost has been in its `state`, in UTC (ISO 8601).
     */
    #[JsonProperty('stateAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $stateAt;

    /**
     * @var DateTime $updatedAt When the boost last changed, in UTC (ISO 8601).
     */
    #[JsonProperty('updatedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $updatedAt;

    /**
     * @param array{
     *   accountId: string,
     *   audience: BoostAudience,
     *   budget: BoostBudget,
     *   channelId: string,
     *   committed: int,
     *   createdAt: DateTime,
     *   currency: string,
     *   endsAt: DateTime,
     *   id: string,
     *   objective: value-of<BoostObjective>,
     *   platform: value-of<BoostPlatform>,
     *   postId: string,
     *   startsAt: DateTime,
     *   state: value-of<BoostState>,
     *   stateAt: DateTime,
     *   updatedAt: DateTime,
     *   beneficiary?: ?string,
     *   failureReason?: ?value-of<BoostFailureReason>,
     *   networkCode?: ?string,
     *   payer?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accountId = $values['accountId'];
        $this->audience = $values['audience'];
        $this->beneficiary = $values['beneficiary'] ?? null;
        $this->budget = $values['budget'];
        $this->channelId = $values['channelId'];
        $this->committed = $values['committed'];
        $this->createdAt = $values['createdAt'];
        $this->currency = $values['currency'];
        $this->endsAt = $values['endsAt'];
        $this->failureReason = $values['failureReason'] ?? null;
        $this->id = $values['id'];
        $this->networkCode = $values['networkCode'] ?? null;
        $this->objective = $values['objective'];
        $this->payer = $values['payer'] ?? null;
        $this->platform = $values['platform'];
        $this->postId = $values['postId'];
        $this->startsAt = $values['startsAt'];
        $this->state = $values['state'];
        $this->stateAt = $values['stateAt'];
        $this->updatedAt = $values['updatedAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
