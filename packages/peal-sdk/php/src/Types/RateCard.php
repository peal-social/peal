<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Every price, band, allowance and default of per-account pricing. Prices are cents excluding tax, billed monthly for the month past; every allowance is per billing account, across the workspaces it pays for.
 */
class RateCard extends JsonSerializableType
{
    /**
     * @var RateCardApiRequestsPerMinute $apiRequestsPerMinute API requests a minute, per key and per application. With a payment method, the server's setting decides.
     */
    #[JsonProperty('apiRequestsPerMinute')]
    public RateCardApiRequestsPerMinute $apiRequestsPerMinute;

    /**
     * @var RateCardAssistant $assistant How the writing assistant's prices are made: its cost, plus a margin.
     */
    #[JsonProperty('assistant')]
    public RateCardAssistant $assistant;

    /**
     * @var int $daysPerMonth An account-day costs this fraction of an account's monthly rate.
     */
    #[JsonProperty('daysPerMonth')]
    public int $daysPerMonth;

    /**
     * @var int $displayVatRate The VAT rate, in percent, of the amount pages show beside the price: France's.
     */
    #[JsonProperty('displayVatRate')]
    public int $displayVatRate;

    /**
     * @var RateCardMeters $meters Each meter's allowances and ceiling.
     */
    #[JsonProperty('meters')]
    public RateCardMeters $meters;

    /**
     * @var RateCardPrices $prices The prices, by currency: US dollars only.
     */
    #[JsonProperty('prices')]
    public RateCardPrices $prices;

    /**
     * @var RateCardStorage $storage Media stored across the billing account, in decimal bytes (fair use).
     */
    #[JsonProperty('storage')]
    public RateCardStorage $storage;

    /**
     * @var int $unverifiedCeiling The most accounts a billing account connects until it paid an invoice.
     */
    #[JsonProperty('unverifiedCeiling')]
    public int $unverifiedCeiling;

    /**
     * @var RateCardX $x X's API, which X bills per call and Peal passes through at X's rates.
     */
    #[JsonProperty('x')]
    public RateCardX $x;

    /**
     * @param array{
     *   apiRequestsPerMinute: RateCardApiRequestsPerMinute,
     *   assistant: RateCardAssistant,
     *   daysPerMonth: int,
     *   displayVatRate: int,
     *   meters: RateCardMeters,
     *   prices: RateCardPrices,
     *   storage: RateCardStorage,
     *   unverifiedCeiling: int,
     *   x: RateCardX,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->apiRequestsPerMinute = $values['apiRequestsPerMinute'];
        $this->assistant = $values['assistant'];
        $this->daysPerMonth = $values['daysPerMonth'];
        $this->displayVatRate = $values['displayVatRate'];
        $this->meters = $values['meters'];
        $this->prices = $values['prices'];
        $this->storage = $values['storage'];
        $this->unverifiedCeiling = $values['unverifiedCeiling'];
        $this->x = $values['x'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
