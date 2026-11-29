<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A boost as asked for: which published post, on which channel and ad account, for whom, with what budget and over which days. `quoteBoost` checks one, `createBoost` makes it.
 */
class NewBoost extends JsonSerializableType
{
    /**
     * @var string $accountId The id of the ad account to spend from, as `listAccounts` answers it. An owner must have allowed it to spend.
     */
    #[JsonProperty('accountId')]
    public string $accountId;

    /**
     * @var BoostAudience $audience Who the boost is shown to.
     */
    #[JsonProperty('audience')]
    public BoostAudience $audience;

    /**
     * @var ?string $beneficiary Who benefits from the ad, 1 to 512 characters. Required when the audience is in the European Union.
     */
    #[JsonProperty('beneficiary')]
    public ?string $beneficiary;

    /**
     * @var BoostBudget $budget The boost's budget.
     */
    #[JsonProperty('budget')]
    public BoostBudget $budget;

    /**
     * @var string $channelId The id of the channel the post is boosted on, one it was published on: a Facebook Page, or an Instagram account connected through its Page.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var string $currency The budget's currency, an ISO 4217 code in capitals, which must be the ad account's.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @var DateTime $endsAt When the run ends, in UTC (ISO 8601). Required: a boost never runs without an end, and runs 90 days at most.
     */
    #[JsonProperty('endsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $endsAt;

    /**
     * @var ?string $payer Who pays for the ad, 1 to 512 characters. Required when the audience is in the European Union.
     */
    #[JsonProperty('payer')]
    public ?string $payer;

    /**
     * @var string $postId The id of the published post to boost.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var value-of<SpecialAdCategory> $specialAdCategory What the ad is about. Only `none` is taken.
     */
    #[JsonProperty('specialAdCategory')]
    public string $specialAdCategory;

    /**
     * @var ?DateTime $startsAt When the run starts, in UTC (ISO 8601), at most 30 days ahead; now when left out.
     */
    #[JsonProperty('startsAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $startsAt;

    /**
     * @param array{
     *   accountId: string,
     *   audience: BoostAudience,
     *   budget: BoostBudget,
     *   channelId: string,
     *   currency: string,
     *   endsAt: DateTime,
     *   postId: string,
     *   specialAdCategory: value-of<SpecialAdCategory>,
     *   beneficiary?: ?string,
     *   payer?: ?string,
     *   startsAt?: ?DateTime,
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
        $this->currency = $values['currency'];
        $this->endsAt = $values['endsAt'];
        $this->payer = $values['payer'] ?? null;
        $this->postId = $values['postId'];
        $this->specialAdCategory = $values['specialAdCategory'];
        $this->startsAt = $values['startsAt'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
